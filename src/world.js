// The temple road and the jungle around it: scanned materials, instanced scenery, light, shadows, mist.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { Post } from './post.js';
import { Tiles, noise3 } from './masonry.js';
import { rng, HALF, PIECE, LANE, FWD, toWorld } from './sim.js';
const V = THREE.Vector3, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ss = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(/shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5[\s\S]*?\) \* 0\.2;/,
  'shadow = 0.0; for ( int i = 0; i < 9; i ++ ) shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 9, phi ) * radius, shadowCoord.z ) ); shadow /= 9.0;');
export const SUN = new V(0.5, 0.52, -0.8).normalize();
const SUNCOL = new THREE.Color(1.0, 0.74, 0.44);

// ---------- instanced things: every kind of prop is one pool, only what the camera can see is sent to the graphics card
class Pool {
  constructor(geo, mat, max, o = {}) { this.items = []; this.far = o.far || 170; this.r = (o.r || (geo.boundingSphere || (geo.computeBoundingSphere(), geo.boundingSphere)).radius) * 1.2; const m = this.mesh = new THREE.InstancedMesh(geo, mat, max); m.count = 0; m.frustumCulled = false; m.castShadow = o.cast !== false; m.receiveShadow = o.recv !== false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.max = max; if (o.order) m.renderOrder = o.order; this.shadowFar = o.shadowFar || 60; }
  add(m4) { const e = m4.elements, it = { e: Float32Array.from(e), x: e[12], y: e[13], z: e[14], r: this.r * Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6])), p: this }; it.i = this.items.push(it) - 1; return it; }
  del(it) { if (it.i < 0) return; const l = this.items.pop(); if (l !== it) { this.items[it.i] = l; l.i = it.i; } it.i = -1; }
  cull(c, f, side) { // c camera position, f view direction, side = [left plane, right plane] normals
    const a = this.mesh.instanceMatrix.array; let n = 0; const far = this.far;
    for (const it of this.items) { const dx = it.x - c.x, dy = it.y - c.y, dz = it.z - c.z, r = it.r, along = dx * f.x + dy * f.y + dz * f.z; if (along < -r - 6 || along > far + r) continue; if (along > 34 && (dx * side[0].x + dz * side[0].z < -r || dx * side[1].x + dz * side[1].z < -r)) continue; if (n >= this.max) break; a.set(it.e, n * 16); n++; }
    this.mesh.count = n; this.mesh.visible = n > 0; if (n) { this.mesh.instanceMatrix.clearUpdateRanges(); this.mesh.instanceMatrix.addUpdateRange(0, n * 16); this.mesh.instanceMatrix.needsUpdate = true; }
  }
}

const COMMON = /* glsl */`uniform sampler2D tNoise; uniform float uTime;
  vec4 nz(vec2 p){ return texture2D(tNoise,p); }`;
const TRANS = /* glsl */`
  #if NUM_DIR_LIGHTS > 0
  { float shT=1.;
    #if NUM_DIR_LIGHT_SHADOWS > 0
      shT=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,1.,directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius*2.,vDirectionalShadowCoord[0]);
    #endif
    vec3 Ls=directionalLights[0].direction; float thru=pow(saturate(dot(geometryViewDir,-Ls)*.5+.5),3.)*.9+.25;
    reflectedLight.directDiffuse+=directionalLights[0].color*thru*shT*diffuseColor.rgb*vec3(1.15,1.2,.35)*uTrans; }
  #endif`;

// anything that swings right in front of the camera dissolves instead of blocking the view
const NEAR = (a, b) => `\n { float nd=length(vViewPosition); if(nd<${b.toFixed(1)}){ float ig=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); if(smoothstep(${a.toFixed(1)},${b.toFixed(1)},nd)<ig+.004) discard; } }\n`;

// leaf cards that hang in the air, too far from any branch, are taken out
const tidy = (leaf, bark, max) => { if (!leaf || !bark || !leaf.index) return; const p = leaf.attributes.position, b = bark.attributes.position, ix = leaf.index.array, out = [], m2 = max * max;
  for (let i = 0; i + 5 < ix.length; i += 6) { let x = 0, y = 0, z = 0, near = false; for (let k = 0; k < 6; k++) { x += p.getX(ix[i + k]) / 6; y += p.getY(ix[i + k]) / 6; z += p.getZ(ix[i + k]) / 6; } for (let k = 0; k < b.count && !near; k++) near = (b.getX(k) - x) ** 2 + (b.getY(k) - y) ** 2 + (b.getZ(k) - z) ** 2 < m2; if (near) for (let k = 0; k < 6; k++) out.push(ix[i + k]); }
  leaf.setIndex(out); };
// tree crowns never hide the runner or the road just ahead: the line of sight stays open
const CLEAR = `\n { float cz=vViewPosition.z, cr=length(vViewPosition.xy*vec2(1.,.85)); float wy=cameraPosition.y-dot(vec3(viewMatrix[1][0],viewMatrix[1][1],viewMatrix[1][2]),vViewPosition); if(uClear>.5&&wy<5.4&&cz<15.&&cr<3.6){ float ig=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); if(max(smoothstep(2.3,3.6,cr),smoothstep(11.,15.,cz))<ig+.004) discard; } }\n`;

export class World {
  constructor(canvas, { base = 'assets/', quality = 'high' } = {}) {
    this.base = base; this.quality = quality;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
    r.outputColorSpace = THREE.LinearSRGBColorSpace; r.toneMapping = THREE.NoToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.info.autoReset = false;
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 420);
    const k = this.key = new THREE.DirectionalLight(SUNCOL, 5.2); k.castShadow = true; k.shadow.bias = -0.0008; k.shadow.normalBias = 0.05; k.shadow.radius = 2.2; const c = k.shadow.camera; c.left = -42; c.right = 42; c.top = 42; c.bottom = -42; c.near = 1; c.far = 190; k.shadow.mapSize.set(quality === 'high' ? 2048 : quality === 'medium' ? 1536 : 1024, quality === 'high' ? 2048 : quality === 'medium' ? 1536 : 1024);
    this.hemi = new THREE.HemisphereLight(0xc4d8dc, 0x55552e, 1.0); this.fireLights = [0, 1, 2].map(() => new THREE.PointLight(0xff8a35, 0, 13, 1.9));
    this.scene.add(k, k.target, this.hemi, ...this.fireLights);
    this.post = new Post(r, quality); this.time = 0; this.pools = {}; this.segs = new Map(); this.fires = []; this.queue = []; this.u = { uClear: { value: 0 }, uTime: { value: 0 }, tNoise: { value: this.noiseTex() } };
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.eu = new THREE.Euler(); this.p = new V(); this.sc = new V();
    const fo = this.post.fog.uniforms, g = this.post.final.uniforms;
    fo.fogColor.value.setRGB(0.40, 0.46, 0.43); fo.keyColor.value.copy(SUNCOL).multiplyScalar(1.75); fo.keyDir.value.copy(SUN); fo.shafts.value = 1; fo.density.value = 0.019; fo.height.value = 17; fo.base.value = -9; fo.reach.value = 175;
    g.exposure.value = 1.22; g.contrast.value = 1.07; g.saturation.value = 1.08; g.bloom.value = 0.34; g.aberr.value = 0.004;
  }
  noiseTex() { // four tiling noises in one small picture
    const N = 256, d = new Uint8Array(N * N * 4), r = rng(77); for (let c = 0; c < 4; c++) { const acc = new Float32Array(N * N); let amp = 1, tot = 0; for (let f = [4, 8, 16, 32][c] || 4, o = 0; o < 4; f *= 2, o++, amp *= 0.5) { const g = Float32Array.from({ length: f * f }, () => r()); tot += amp; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N * f, v = y / N * f, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b), q = (p, w) => g[(w % f) * f + (p % f)]; acc[y * N + x] += amp * lerp(lerp(q(i, j), q(i + 1, j), s), lerp(q(i, j + 1), q(i + 1, j + 1), s), t); } } for (let i = 0; i < N * N; i++) d[i * 4 + c] = clamp((acc[i] / tot - 0.5) * 1.7 + 0.5, 0, 1) * 255; }
    const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
  }
  async tex(name, srgb, rep = true) { const c = this.tc || (this.tc = new Map()); if (!c.has(name)) c.set(name, new THREE.TextureLoader().loadAsync(this.base + 'tex/' + name + '.webp' + this.ver).then((t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.flipY = rep || name.startsWith('coin'); t.anisotropy = this.quality === 'low' ? 2 : 8; this.step && this.step(); return t; })); return c.get(name); }
  // Scanned surface projected from the world axes. o: scale (metres per picture), moss, wet, soil, disp, tint, own (separate stones get their own part of the picture)
  async surface(n, o = {}) {
    const [c, nn, m, sc, sn] = await Promise.all([this.tex(n + '_c', true), this.tex(n + '_n'), this.tex(n + '_m'), this.tex('brown_mud_leaves_01_c', true), this.tex('brown_mud_leaves_01_n')]);
    const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: o.env || 0.85, side: o.side || THREE.FrontSide }); mat.defines = { STANDARD: '' }; for (const k of ['OWN', 'DISP', 'SOIL', 'EDGE']) if (o[k.toLowerCase()]) mat.defines[k] = 1;
    const u = { ...this.u, tC: { value: c }, tN: { value: nn }, tM: { value: m }, tSC: { value: sc }, tSN: { value: sn }, uS: { value: 1 / (o.scale || 2) }, uMoss: { value: o.moss == null ? 0.5 : o.moss }, uWet: { value: o.wet || 0 }, uTint: { value: new THREE.Color(...(o.tint || [1, 1, 1])) }, uDisp: { value: o.disp || 0 }, uNK: { value: o.nk || 1 } };
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n varying vec3 vW,vWN; varying vec3 vL; varying vec3 vRnd; uniform sampler2D tM; uniform float uS,uDisp;')
        .replace('#include <begin_vertex>', `vec3 transformed=vec3(position); vL=position; mat4 IM=modelMatrix;
          #ifdef USE_INSTANCING
            IM=modelMatrix*instanceMatrix;
          #endif
          vRnd=vec3(0.);
          #ifdef OWN
            vRnd=fract(sin(vec3(dot(IM[3].xyz,vec3(12.9,78.2,37.7)),dot(IM[3].xyz,vec3(39.3,11.1,83.1)),dot(IM[3].xyz,vec3(73.1,52.2,9.1))))*4375.5);
          #endif
          vec4 wp0=IM*vec4(position,1.); vWN=normalize(mat3(IM)*normal);
          #ifdef DISP
            if(normal.y>.9){ float hh=textureLod(tM,vec2(wp0.x,-wp0.z)*uS,1.5).b; transformed.y+=(hh-.75)*uDisp; }
          #endif
          vW=(IM*vec4(transformed,1.)).xyz;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vW,vWN,vL,vRnd; uniform sampler2D tC,tN,tM,tSC,tSN; uniform float uS,uMoss,uWet,uNK; uniform vec3 uTint; ${COMMON}
        vec3 gT,gB,gTn; float gRough,gAO,gUp;`)
        .replace('#include <map_fragment>', `
          vec3 wn=normalize(vWN), an=abs(wn); vec2 uv; vec2 dx,dy; vec3 pdx=dFdx(vW),pdy=dFdy(vW); float sg;
          if(an.y>.62){ uv=vec2(vW.x,-vW.z); dx=vec2(pdx.x,-pdx.z); dy=vec2(pdy.x,-pdy.z); gT=vec3(1.,0.,0.); gB=vec3(0.,0.,-1.); }
          else if(an.x>an.z){ sg=-sign(wn.x); uv=vec2(vW.z*sg,vW.y); dx=vec2(pdx.z*sg,pdx.y); dy=vec2(pdy.z*sg,pdy.y); gT=vec3(0.,0.,sg); gB=vec3(0.,1.,0.); }
          else { sg=sign(wn.z); uv=vec2(vW.x*sg,vW.y); dx=vec2(pdx.x*sg,pdx.y); dy=vec2(pdy.x*sg,pdy.y); gT=vec3(sg,0.,0.); gB=vec3(0.,1.,0.); }
          vec2 wuv=uv; uv=uv*uS+vRnd.xy*7.; dx*=uS; dy*=uS;
          vec3 cc=textureGrad(tC,uv,dx,dy).rgb, mm=textureGrad(tM,uv,dx,dy).rgb; gTn=textureGrad(tN,uv,dx,dy).xyz*2.-1.; gTn.xy*=uNK; gRough=mm.g; gAO=mm.r; float ht=mm.b; gUp=wn.y;
          vec2 q=vW.xz+vec2(vW.y*.7,vW.y*.4); vec4 a1=nz(q*.021), a2=nz(q*.13), a3=nz(wuv*1.1);
          cc*=uTint*(.72+.56*a1.r)*(.86+.28*a2.g); cc*=mix(vec3(1.),vec3(1.06,1.,.9),a2.r);
          // damp stone gets darker towards the ground and under ledges
          #ifdef SOIL
            float so=smoothstep(.50,.66,a2.b*.55+a1.g*.45+(1.-ht)*.26-.12); 
            #ifdef EDGE
              so=max(so,smoothstep(2.0,2.9,abs(vL.x)+(a2.g-.5)*1.4)*smoothstep(.1,.5,a2.r+.2));
            #endif
            so*=smoothstep(.5,.85,wn.y);
            vec2 su=vec2(vW.x,-vW.z)*.42; vec3 sc=texture2D(tSC,su).rgb; vec3 st=texture2D(tSN,su).xyz*2.-1.;
            cc=mix(cc,sc*.95,so); gTn=mix(gTn,st,so); gRough=mix(gRough,.92,so); gAO=mix(gAO,1.,so*.6);
          #endif
          float mk=smoothstep(.0,.34,uMoss-1.02+a1.b*.62+a2.a*.34+(1.-ht)*.30+max(wn.y,-.1)*.22+(a3.a-.5)*.16);
          vec3 mt=texture2D(tSC,wuv*.83).rgb; float fz=clamp(dot(mt,vec3(.4,.5,.1))*3.1*.6+nz(wuv*4.7).a*.5,0.,1.3); vec3 mc=mix(vec3(.022,.034,.008),vec3(.115,.150,.034),fz)*mix(vec3(1.),vec3(1.22,1.02,.72),a2.b);
          cc=mix(cc,mc,mk*.9); gTn=normalize(mix(gTn,vec3((a3.ba-.5)*1.3,1.),mk*.8)); gRough=mix(gRough,.96,mk); gAO=mix(gAO,.45+.55*fz,mk);
          float wet=uWet*smoothstep(.42,.64,a1.a*.6+a2.g*.4)*smoothstep(.7,.95,wn.y), pud=smoothstep(.62,.22,ht)*wet; cc*=1.-.42*wet*(1.-mk*.5); gRough=mix(gRough,mix(.34,.07,pud),wet*(1.-mk*.8)); gTn=normalize(mix(gTn,vec3(0.,0.,1.),pud*.85));
          diffuseColor.rgb*=cc;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(gRough,.05,1.);')
        .replace('#include <normal_fragment_maps>', 'vec3 wN2=normalize(normalize(vWN)*max(gTn.z,.2)+gT*gTn.x+gB*gTn.y); normal=normalize((viewMatrix*vec4(wN2,0.)).xyz);')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=gAO; reflectedLight.indirectSpecular*=gAO*gAO*smoothstep(-1.,.4,gUp); reflectedLight.directDiffuse*=mix(.6,1.,gAO);');
    };
    mat.customProgramCacheKey = () => 'surf' + JSON.stringify(mat.defines); mat.userData.u = u; return mat;
  }
  // Leaves: cut-out, two sided, light shines through, moves in the wind
  leaf(map, normalMap, o = {}) {
    const mat = new THREE.MeshStandardMaterial({ map, normalMap: normalMap || null, roughness: o.rough || 0.62, metalness: 0, side: THREE.DoubleSide, alphaTest: o.cut || 0.45, envMapIntensity: o.env || 0.55 }); if (normalMap) mat.normalScale.set(0.8, -0.8);
    const u = { ...this.u, uSway: { value: o.sway || 0.03 }, uTrans: { value: o.trans == null ? 0.55 : o.trans }, uTint: { value: new THREE.Color(...(o.tint || [1, 1, 1])) } }; if (this.quality !== 'low') mat.alphaToCoverage = true;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n uniform float uTime,uSway; varying vec3 vRC;').replace('#include <begin_vertex>', `#include <begin_vertex>
        mat4 IM=modelMatrix;
        #ifdef USE_INSTANCING
          IM=modelMatrix*instanceMatrix;
        #endif
        vec3 wb=(IM*vec4(transformed,1.)).xyz; float hs=${o.hang ? '((uv.y-.5)*2.)' : 'max(0.,position.y)'}; vec2 sw=vec2(sin(uTime*1.3+wb.x*.35+wb.y*.2)+.5*sin(uTime*2.9+wb.z*.9+wb.x),cos(uTime*1.1+wb.z*.4+wb.y*.25)+.5*sin(uTime*3.3+wb.x*1.1)); transformed.xz+=sw*uSway*min(hs,${(o.maxh || 1).toFixed(1)}); vRC=fract(sin(vec3(dot(floor(IM[3].xyz*3.),vec3(12.9,78.2,37.7)),dot(floor(IM[3].xyz*3.),vec3(39.3,11.1,83.1)),1.))*4375.5);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n uniform float uTrans,uClear; uniform vec3 uTint; varying vec3 vRC;')
        .replace('#include <map_fragment>', NEAR(1.6, 3.4) + (o.dome ? CLEAR : '') + '#include <map_fragment>\n diffuseColor.rgb*=uTint*mix(vec3(.72,.8,.7),vec3(1.2,1.1,.85),vRC.x);')
        .replace('#include <normal_fragment_begin>', o.dome ? 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal; float faceDirection=1.;' : '#include <normal_fragment_begin>')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + TRANS);
    };
    mat.customProgramCacheKey = () => 'leafB' + (o.dome ? 1 : 0) + (o.hang ? 1 : 0) + (o.maxh || 1); mat.userData.u = u; return mat;
  }
  // Sculpted or scanned object with its own pictures; moss settles on top so it belongs here
  object(map, normalMap, orm, o = {}) {
    const mat = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: orm || null, aoMap: orm || null, metalnessMap: o.metal ? orm : null, roughness: orm ? 1 : o.rough || 0.86, metalness: o.metal ? 1 : 0, envMapIntensity: o.env || 0.85 }); mat.normalScale.set(o.nk || 1, -(o.nk || 1)); if (o.emissive) mat.emissive.set(o.emissive);
    const u = { ...this.u, uMoss: { value: o.moss || 0 }, uTint: { value: new THREE.Color(...(o.tint || [1, 1, 1])) } }; if (o.grain) { mat.defines = { STANDARD: '', GRAIN: 1 }; u.tGC = { value: o.grain[0] }; u.tGN = { value: o.grain[1] }; }
    mat.onBeforeCompile = (s) => { Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n varying vec3 vW,vWN;').replace('#include <begin_vertex>', `#include <begin_vertex>
        mat4 IM=modelMatrix;
        #ifdef USE_INSTANCING
          IM=modelMatrix*instanceMatrix;
        #endif
        vW=(IM*vec4(position,1.)).xyz; vWN=normalize(mat3(IM)*normal);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n varying vec3 vW,vWN; uniform float uMoss; uniform vec3 uTint; ${COMMON} float gMk=0.;
        #ifdef GRAIN
          uniform sampler2D tGC,tGN; vec3 gGn=vec3(0.);
        #endif`)
        .replace('#include <map_fragment>', NEAR(1.4, 3.0) + `#include <map_fragment>
          vec4 a1=nz(vW.xz*.05+vW.y*.03), a2=nz(vW.xz*.33+vW.yy*.21), a3=nz(vW.xz*1.3+vW.yx*.7); diffuseColor.rgb*=uTint*(.8+.4*a1.r); 
          #ifdef GRAIN
            { vec3 bw=pow(abs(normalize(vWN)),vec3(4.)); bw/=bw.x+bw.y+bw.z; const float gs=.62; vec2 ux=vW.zy*gs,uy=vW.xz*gs,uz=vW.xy*gs;
              vec3 gc=texture2D(tGC,ux).rgb*bw.x+texture2D(tGC,uy).rgb*bw.y+texture2D(tGC,uz).rgb*bw.z; float gl=dot(gc,vec3(.3,.6,.1)); diffuseColor.rgb*=mix(vec3(1.),clamp(gc/.16,0.,2.2),.62);
              vec3 nx=texture2D(tGN,ux).xyz*2.-1.,ny=texture2D(tGN,uy).xyz*2.-1.,n3=texture2D(tGN,uz).xyz*2.-1.; gGn=vec3(0.,nx.y,nx.x)*bw.x+vec3(ny.x,0.,ny.y)*bw.y+vec3(n3.x,n3.y,0.)*bw.z; }
          #endif
          gMk=smoothstep(.0,.3,uMoss-1.+a1.b*.4+a2.a*.35+vWN.y*.45+(a3.a-.5)*.2); float fz=a3.b*.6+nz(vW.xz*4.1+vW.yy*2.).a*.6;
          diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.018,.028,.006),vec3(.105,.135,.026),fz*fz*1.25),gMk*.92);`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.96,gMk);').replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef GRAIN
          normal=normalize(normal+(viewMatrix*vec4(gGn,0.)).xyz*.85);
        #endif`); };
    mat.customProgramCacheKey = () => 'obj' + (o.grain ? 1 : 0); return mat;
  }
  async load(onStep) {
    this.ver = typeof __VER__ === 'undefined' ? '' : __VER__; this.step = onStep; const L = new GLTFLoader(); L.setMeshoptDecoder(MeshoptDecoder); const B = this.base, glb = (f) => L.loadAsync(B + f + this.ver).then((g) => { onStep && onStep(); return g; });
    const [props, sculpt, sky] = await Promise.all([glb('props.glb'), glb('sculpts.glb').catch(() => null), new HDRLoader().loadAsync(B + 'tex/sky.hdr' + this.ver)]);
    this.G = {}; const grab = (g) => g && g.scene.traverse((o) => { if (o.isMesh) { const k = o.name || o.parent.name; o.updateMatrixWorld(true); const q = o.geometry; for (const n of Object.keys(q.attributes)) { const A = q.attributes[n], f = new Float32Array(A.count * A.itemSize); for (let i = 0; i < A.count; i++) for (let c = 0; c < A.itemSize; c++) f[i * A.itemSize + c] = A.getComponent(i, c); q.setAttribute(n, new THREE.BufferAttribute(f, A.itemSize)); } q.applyMatrix4(o.matrixWorld); q.computeBoundingSphere(); this.G[k] = q; } }); grab(props); grab(sculpt); for (const t of ['A', 'B', 'C', 'D']) tidy(this.G[`tree${t}_leaf`], this.G[`tree${t}_bark`], t === 'C' ? 2.5 : 2.1);
    this.sky(sky); await this.materials(); this.build();
  }
  sky(hdr) {
    hdr.minFilter = hdr.magFilter = THREE.LinearFilter; hdr.wrapS = THREE.RepeatWrapping; const az = Math.atan2(SUN.z, SUN.x) - Math.atan2(0.766, 0.643);
    const m = this.skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { ...this.u, tSky: { value: hdr }, az: { value: az }, sun: { value: SUN }, sunCol: { value: SUNCOL }, disc: { value: 1 } }, vertexShader: 'varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
      fragmentShader: `varying vec3 d; uniform sampler2D tSky,tNoise; uniform float az,uTime,disc; uniform vec3 sun,sunCol;
        float ridge(float a,float s,float o){ return texture2D(tNoise,vec2(a*s,o)).r*.65+texture2D(tNoise,vec2(a*s*4.,o+.3)).g*.25+texture2D(tNoise,vec2(a*s*19.,o+.6)).b*.05; }
        void main(){ vec3 v=normalize(d); float a=atan(v.z,v.x); float yy=max(v.y,.012); vec2 uv=vec2((a-az)*.15915494+.5,asin(clamp(yy,-1.,1.))*.31830988+.5);
          vec3 c=texture2D(tSky,uv).rgb; c=c*vec3(1.05,.98,.86)*.8; float mu=max(0.,dot(v,sun)); vec3 haze=mix(vec3(.50,.55,.55),vec3(1.55,1.12,.66),pow(mu,3.))*.95; c=mix(haze,c,smoothstep(-.02,.42,v.y)); c+=sunCol*(pow(mu,900.)*26.*disc+pow(mu,60.)*.9+pow(mu,8.)*.35);
          float e=v.y, w=a*.15915494; for(int i=0;i<3;i++){ float f=float(i), h=.17-.052*f+(ridge(w+.13*f,3.,.11+.27*f)-.5)*(.30-.05*f); float k=smoothstep(h+.004,h-.004,e); vec3 rc=mix(haze*.80,vec3(.10,.14,.11),.18+.20*f); rc=mix(rc,haze,smoothstep(h,-.12,e)*.75); c=mix(c,rc,k*.9); }
          gl_FragColor=vec4(c,1.); }` });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 32), m); dome.frustumCulled = false; dome.renderOrder = -5; const es = new THREE.Scene(); es.add(dome); m.uniforms.disc.value = 0; const pm = new THREE.PMREMGenerator(this.renderer);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(200, 24).rotateX(-Math.PI / 2).translate(0, -20, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.10, 0.12, 0.05) })); es.add(floor); this.scene.environment = pm.fromScene(es, 0.02, 0.1, 500).texture; this.scene.environmentIntensity = 0.95; m.uniforms.disc.value = 1; this.scene.add(dome); pm.dispose();
  }
  async materials() {
    const T = (n, s, r) => this.tex(n, s, r), M = this.M = {};
    const [fl, floorT, wall, blocks, terrain, cliff, bark] = await Promise.all([
      T('foliage_c', true, false), this.surface('monastery_stone_floor', { scale: 2.6, moss: 0.37, wet: 1, disp: 0.10, soil: 1, edge: 1, tint: [2.05, 2.0, 1.85], nk: 1.2 }), this.surface('japanese_stone_wall', { scale: 2.4, moss: 0.52, tint: [1.05, 1.05, 0.95], nk: 1.2 }), this.surface('mossy_rock', { scale: 1.7, moss: 0.47, own: 1, tint: [1.45, 1.4, 1.28], nk: 1.2 }), this.surface('brown_mud_leaves_01', { scale: 2.2, moss: 0.60, wet: 0.3, tint: [1.2, 1.12, 1.0], nk: 1.4 }), this.surface('rock_pitted_mossy', { scale: 4, moss: 0.66, tint: [0.62, 0.64, 0.56], nk: 1.3 }), Promise.all([T('bark_willow_c', true), T('bark_willow_n'), T('bark_willow_m')])]);
    Object.assign(M, { floor: floorT, wall, blocks, terrain, cliff }); M.bark = this.object(bark[0], bark[1], null, { moss: 0.72, tint: [1.75, 1.6, 1.3], rough: 0.93, nk: 1.5 }); M.bark.normalScale.set(1.5, 1.5);
    M.canopy = this.leaf(fl, null, { dome: 1, sway: 0.012, maxh: 14, trans: 0.75, rough: 0.72, tint: [0.92, 1.0, 0.72], cut: 0.4 }); M.bush = this.leaf(fl, null, { dome: 1, sway: 0.03, trans: 0.6, rough: 0.66, tint: [1.0, 1.05, 0.72], cut: 0.4 }); M.vine = this.leaf(fl, null, { hang: 1, sway: 0.06, trans: 0.5, tint: [0.75, 0.85, 0.6], cut: 0.4 });
    for (const [k, n, t] of [['fern', 'fern_02', [1.5, 1.45, 1.0]], ['anth', 'anthurium_botany_01', [1.3, 1.3, 1.0]], ['cala', 'calathea_orbifolia_01', [1.25, 1.3, 1.05]], ['weed', 'weed_plant_02', [1.1, 1.1, 0.8]]]) M[k] = this.leaf(await T(n + '_c', true, false), await T(n + '_n', false, false), { sway: 0.05, trans: 0.5, tint: t }); M.pach = this.leaf(await T('pachira_leaves_c', true, false), null, { sway: 0.03, trans: 0.5, tint: [1.15, 1.15, 0.8] });
    for (const [k, n, o] of [['rock', 'rock_moss_set_02', { moss: 0.62, tint: [0.95, 0.95, 0.86] }], ['rf1', 'rock_face_01', { moss: 0.8, tint: [0.72, 0.72, 0.62] }], ['rf2', 'rock_face_02', { moss: 0.72, tint: [0.75, 0.75, 0.62] }], ['cl', 'namaqualand_cliff_01', { moss: 0.78, tint: [0.72, 0.74, 0.64] }], ['log', 'dead_tree_trunk', { moss: 0.62, tint: [1.7, 1.6, 1.35] }], ['log2', 'dead_tree_trunk_02', { moss: 0.68, tint: [1.15, 1.1, 0.95] }]]) M[k] = this.object(await T(n + '_c', true, false), await T(n + '_n', false, false), null, { rough: 0.9, ...o });
    const grain = [await T('mossy_rock_c', true), await T('mossy_rock_n')]; for (const n of ['arch', 'column', 'wallblock', 'face', 'brazier', 'idol']) if (this.G['if_' + n]) { const [c, nn, o] = await Promise.all([T('if_' + n + '_c', true, false), T('if_' + n + '_n', false, false), T('if_' + n + '_m', false, false)]); M[n] = this.object(c, nn, o, n === 'idol' ? { metal: 1, env: 1.6, tint: [1.25, 1.1, 0.8] } : { moss: 0.46, tint: [0.92, 0.94, 0.86], grain }); }
    const [cc, cn] = await Promise.all([T('coin_c', true, false), T('coin_n', false, false)]); M.coin = new THREE.MeshStandardMaterial({ map: cc, normalMap: cn, normalScale: new THREE.Vector2(1.6, 1.6), metalness: 1, roughness: 0.27, color: new THREE.Color(2.1, 1.7, 1.05), envMapIntensity: 1.7, emissive: 0x5a3000, emissiveMap: cc, emissiveIntensity: 0.55 });
    M.fire = this.fireMat(0); M.jet = this.fireMat(1); M.dust = null;
  }
  fireMat(jet) {
    return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide, uniforms: this.u,
      vertexShader: `varying vec2 vU; varying float vS; void main(){ vU=uv; vec3 o=instanceMatrix[3].xyz; vS=fract(dot(o,vec3(.37,.11,.73))); ${jet ? 'vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.);' : 'vec3 w=(modelMatrix*vec4(o,1.)).xyz; vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]); float s=length(instanceMatrix[1].xyz); vec4 p=viewMatrix*vec4(w+r*position.x*s+vec3(0.,position.y*s,0.),1.);'} gl_Position=projectionMatrix*p; }`,
      fragmentShader: `varying vec2 vU; varying float vS; uniform sampler2D tNoise; uniform float uTime;
        void main(){ ${jet ? 'float along=abs(vU.x-.5)*2.; float y=(1.-along); vec2 q=vec2(vU.y*.55+vS,along*.42+uTime*1.5); float n=texture2D(tNoise,q*vec2(.8,.55)).g, n2=texture2D(tNoise,q*vec2(2.1,1.3)+.3).b; float w=.16+.30*(1.-along); float d=abs(vU.y-.5+(n-.5)*.42*(1.-along*.6)+.05*(1.-along)); float f=smoothstep(w,w*.12,d+(n2-.5)*.26)*(.55+.6*n2);' : 'vec2 q=vec2(vU.x*.5+vS,vU.y*.42-uTime*.95); float n=texture2D(tNoise,q*vec2(1.,.8)).g, n2=texture2D(tNoise,q*vec2(2.3,1.7)+.4).b; float x=(vU.x-.5)*2.+(n-.5)*1.1*vU.y; float w=(1.-vU.y)*(.35+.6*smoothstep(0.,.22,vU.y)); float f=smoothstep(w,w*.15,abs(x))*smoothstep(1.,.35,vU.y+(n2-.45)*.9)*smoothstep(0.,.07,vU.y);'}
          f=clamp(f,0.,1.); vec3 c=mix(vec3(1.6,.22,.02),vec3(4.2,1.7,.35),smoothstep(.25,.75,f)); c=mix(c,vec3(7.,4.6,1.9),smoothstep(.7,1.,f)); gl_FragColor=vec4(c*f*1.5,f*.55); }` });
  }
  pool(name, geo, mat, max, o) { if (!geo || !mat) return; const p = this.pools[name] = new Pool(geo, mat, max, o); this.scene.add(p.mesh); return p; }
  build() {
    const G = this.G, M = this.M, H = this.quality === 'low' ? 0.5 : 1, P = (...a) => this.pool(...a);
    P('floor', Tiles.floor(), M.floor, 90, { cast: false }); P('corner', Tiles.corner(), M.floor, 10, { cast: false });
    for (let k = 0; k < 3; k++) P('edge' + k, Tiles.edge(11 + k), M.floor, 24, {}); for (const two of [0, 1]) for (const [k, a, b] of [['n', 1, 0], ['m', 0, 0], ['f', 0, 1]]) P('nar' + two + k, Tiles.narrow(21 + two * 3 + a, two ? -0.95 : 0.55, a, b), M.floor, 16, {});
    P('body', Tiles.body(), M.wall, 160, { r: 8 }); P('slab', new THREE.BoxGeometry(0.3, 4.6, 4.3, 1, 8, 8).translate(0.42, 2.2, 0), M.wall, 30, { r: 5 }); P('pier', Tiles.pier(4), M.blocks, 40, { r: 9 });
    for (let k = 0; k < 4; k++) P('par' + k, Tiles.parapet(31 + k, 0.12 + k * 0.13), M.blocks, 60, { far: 120 }); for (let k = 0; k < 2; k++) P('ruin' + k, Tiles.parapet(41 + k, 0.9), M.blocks, 60, { far: 90 });
    for (let k = 0; k < 3; k++) P('wall' + k, Tiles.wall(51 + k), M.blocks, 60, { r: 5 }); for (let k = 0; k < 2; k++) { P('beam' + k, Tiles.beam(61 + k), M.blocks, 14); P('low' + k, Tiles.low(65 + k), M.blocks, 14); P('stump' + k, Tiles.stump(71 + k), M.blocks, 20); P('rub' + k, Tiles.rubble(81 + k), M.blocks, 70, { far: 60 }); }
    for (const t of ['A', 'B', 'C', 'D']) { P('bark' + t, G[`tree${t}_bark`], M.bark, 90, { r: 34 }); P('leaf' + t, G[`tree${t}_leaf`], M.canopy, 90, { r: 34 }); }
    for (const [n, c, far] of [['fern', 4, 75], ['anth', 3, 55], ['cala', 3, 45], ['weed', 3, 24]]) for (let k = 0; k < c; k++) P(n + k, G[n + k], M[n], Math.round(230 * H), { far: far * (H < 1 ? 0.7 : 1), cast: n === 'fern' && H === 1 }); for (let k = 0; k < 2; k++) P('pach' + k, G['pach' + k], M.pach, 60, { far: 75 });
    for (let k = 0; k < 5; k++) P('rock' + k, G['rock' + k], M.rock, 60, { far: 110 }); P('rf1', G.rock_face_01, M.rf1, 30); P('rf2', G.rock_face_02, M.rf2, 30); P('cl', G.namaqualand_cliff_01, M.cl, 30); P('log', G.dead_tree_trunk, M.log, 16); P('log2', G.dead_tree_trunk_02, M.log2, 16);
    for (const [n, c] of [['arch', 12], ['column', 60], ['wallblock', 20], ['face', 24], ['brazier', 40]]) P(n, G['if_' + n], M[n], c); P('idol', G.if_idol, M.idol, 6);
    const vq = (cx) => { const g = new THREE.PlaneGeometry(1.7, 1, 6, 5); const p = g.attributes.position, u = g.attributes.uv; for (let i = 0; i < p.count; i++) { p.setY(i, p.getY(i) - 0.5); p.setZ(i, 0.05 + 0.16 * Math.sin((p.getX(i) + 0.8) * 2.3) * (0.4 - p.getY(i))); u.setXY(i, (cx + u.getX(i)) / 4, 0.5 + (1 - u.getY(i)) * 0.495); } u.needsUpdate = true; g.computeVertexNormals(); return g; };
    for (let k = 0; k < 3; k++) P('vine' + k, vq(k), M.vine, Math.round(150 * H), { r: 4, far: 95, cast: H === 1 }); for (const g of ['vine0', 'vine1', 'vine2']) this.pools[g].mesh.geometry.attributes.uv.needsUpdate = true;
    const bush = (seed) => { const q = rng(seed), p = [], nn = [], uv = [], ix = [], a = new V(), X = new V(), Y = new V(), N = new V(), cells = [[0, 0], [1, 0], [0, 0], [3, 1], [3, 0]]; for (let i = 0; i < 15; i++) { const an = q() * 6.283, el = Math.pow(q(), 0.8) * 1.45, R = 0.32 + q() * 0.3; N.set(Math.cos(an) * Math.cos(el), Math.sin(el), Math.sin(an) * Math.cos(el)); a.copy(N).multiplyScalar(R); a.y = a.y * 0.9 + 0.22; N.x += q() * 0.9 - 0.45; N.z += q() * 0.9 - 0.45; N.normalize(); X.set(q() - 0.5, q() - 0.5, q() - 0.5).cross(N).normalize(); Y.crossVectors(N, X); const s = 0.62 + q() * 0.35, [cx, cy] = q.pick(cells), b = p.length / 3; for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const h = a.clone().addScaledVector(X, (u - 0.5) * s).addScaledVector(Y, (v - 0.5) * s); p.push(h.x, Math.max(-0.05, h.y), h.z); const d = new V(h.x, h.y * 0.9 + 0.25, h.z).normalize(); nn.push(d.x, d.y, d.z); uv.push((cx + 0.03 + u * 0.94) / 4, (cy + 0.03 + v * 0.94) / 2); } ix.push(b, b + 1, b + 2, b, b + 2, b + 3); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); return g; };
    for (let k = 0; k < 4; k++) P('bush' + k, bush(7 + k), M.bush, Math.round(420 * H), { far: 120 });
    const coin = new THREE.CylinderGeometry(0.27, 0.27, 0.055, 32, 1).rotateX(Math.PI / 2), uv = coin.attributes.uv, cp = coin.attributes.position, cn = coin.attributes.normal; for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + cp.getX(i) / 0.55 * Math.sign(cn.getZ(i) || 1), 1 - (0.5 + cp.getY(i) / 0.55)); for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); P('coin', coin, M.coin, 260, { far: 95, cast: false });
    const fq = new THREE.PlaneGeometry(1, 1.25).translate(0, 0.6, 0); P('fire', fq, M.fire, 40, { cast: false, recv: false, order: 6, far: 140 }); const jq = new THREE.PlaneGeometry(1, 1, 1, 1); P('jet', jq, M.jet, 40, { cast: false, recv: false, order: 6, far: 120 });
    this.dyn = new Set();
  }
  mat(seg, s, x, y, yaw = 0, k = 1, rx = 0, rz = 0) { const w = toWorld(seg, s, x); this.eu.set(rx, -seg.h * Math.PI / 2 + yaw, rz, 'YXZ'); return this.m4.compose(this.p.set(w.x, y, w.z), this.q.setFromEuler(this.eu), typeof k === 'number' ? this.sc.set(k, k, k) : this.sc.set(k[0], k[1], k[2])); }
  put(S, name, s, x, y, yaw, k, rx, rz) { const p = this.pools[name]; if (!p) return null; const it = p.add(this.mat(S.seg, s, x, y, yaw, k, rx, rz)); S.items.push(it); return it; }
  fire(S, s, x, y, k) { this.put(S, 'fire', s, x, y, 0, k); const w = toWorld(S.seg, s, x); const f = { x: w.x, y: y + 0.5 * k, z: w.z, k, seg: S.seg.id }; this.fires.push(f); S.fires.push(f); }
  spawn(seg, now) { if (this.segs.has(seg.id) || !seg.end) return; const S = { seg, items: [], fires: [], meshes: [], obj: new Map() }; this.segs.set(seg.id, S); const it = this.decorate(S); if (now) { while (!it.next().done); } else this.queue.push({ id: seg.id, it }); }
  drop(id) { const S = this.segs.get(id); if (!S) return; this.segs.delete(id); this.queue = this.queue.filter((q) => q.id !== id); for (const it of S.items) it.p.del(it); for (const m of S.meshes) { this.scene.remove(m); m.geometry.dispose(); } this.fires = this.fires.filter((f) => f.seg !== id); }
  work(ms) { const t = performance.now(); while (this.queue.length && performance.now() - t < ms) { if (this.queue[0].it.next().done) this.queue.shift(); } }
  // sideways limits: which stretch of the land beside this segment belongs to it (corners are cut diagonally)
  span(seg, x) { const a = Math.abs(x), side = x < 0 ? 'L' : 'R', s0 = seg.from == null ? -40 : seg.from === side ? a : seg.fork ? 0 : -a, s1 = seg.end === 'T' || seg.end === side ? seg.len - a : seg.len + a; return [s0, s1]; }
  ground(seg, x, wx, wz) { const a = Math.abs(x) - HALF; const n = noise3(wx * 0.11, 0, wz * 0.11) - 0.5, f = noise3(wx * 0.7, 3, wz * 0.7) - 0.5;
    if (seg.zone === 'canyon') return a < 1.15 ? -0.06 : lerp(-0.06, 5.0, ss(1.15, 1.6, a)) + Math.max(0, a - 2) * 0.34 + n * 2.6 * ss(2, 7, a) + f * 0.3;
    return -0.07 + ss(0.1, 1.4, a) * 0.17 + Math.max(0, a - 1.6) * 0.11 + n * 2.2 * ss(1.2, 9, a) + f * 0.26 * ss(0.3, 1.6, a); }
  *decorate(S) {
    const seg = S.seg, r = rng(seg.seed), put = (...a) => this.put(S, ...a), P = this.pools, Z = seg.zone, n = seg.n, L = seg.len, pc = (i) => HALF + (i + 0.5) * PIECE, PI = Math.PI, has = (k) => !!P[k];
    // --- the road itself
    const kind = new Array(n).fill('f'), cor = new Set(); for (const f of seg.features) { if (f.kind === 'gap') { for (let k = 0; k < f.n; k++) kind[f.i + k] = 'x'; kind[f.i - 1] = 'e'; kind[f.i + f.n] = 'E'; } if (f.kind === 'narrow') for (let k = 0; k < f.n; k++) kind[f.i + k] = (f.side > 0 ? 'R' : 'L') + (f.two ? 1 : 0) + (k === 0 ? 'n' : k === f.n - 1 ? 'f' : 'm'); for (let k = -1; k <= f.n; k++) cor.add(f.i + k); }
    if (seg.from == null) for (let i = -9; i < 1; i++) put('floor', pc(i) - (i < 0 ? 0 : 5), 0, 0, 0);
    const wallAt = (s, side) => { put('wall' + r.int(0, 2), s, side * (HALF + 0.24), 0, side > 0 ? 0 : PI); };
    for (let i = 0; i < n; i++) {
      const k = kind[i], s = pc(i); if (k === 'f') put('floor', s, 0, 0, r() < 0.5 ? 0 : PI); else if (k === 'e') put('edge' + r.int(0, 2), s, 0, 0, 0); else if (k === 'E') put('edge' + r.int(0, 2), s, 0, 0, PI); else if (k !== 'x') { const rot = k[0] === 'L'; put('nar' + k[1] + (rot ? { n: 'f', f: 'n', m: 'm' }[k[2]] : k[2]), s, 0, 0, rot ? PI : 0); }
      if (Z === 'causeway' && k !== 'x') for (const side of [-1, 1]) { const gone = k.length === 3 && (k[0] === 'R') === (side < 0); if (gone) continue; put('body', s, 0, 0, side > 0 ? 0 : PI);
        const broken = r() < 0.2; put(broken ? 'ruin' + r.int(0, 1) : 'par' + r.int(0, 3), s, side * (HALF + 0.12), 0, side > 0 ? 0 : PI); if (r() < 0.5) put('vine' + r.int(0, 2), s + r() * 2 - 1, side * (HALF + 0.52), broken ? 0 : 0.75, side * PI / 2, [1, 1.6 + r() * 2.4, 1]); if (r() < 0.22) put('vine' + r.int(0, 1), s + r() * 2 - 1, side * (HALF - 0.16), 0.8, -side * PI / 2, [0.9, 0.7, 1]); }
      if (Z !== 'causeway') for (const side of [-1, 1]) { const cut = k === 'x' || (k.length === 3 && (k[0] === 'R') === (side < 0)); if (!cut && Z === 'jungle' && r() < 0.42) put(r() < 0.75 ? 'ruin' + r.int(0, 1) : 'par' + r.int(0, 3), s, side * (HALF + 0.2), -0.12, side > 0 ? 0 : PI); if (Z === 'canyon') wallAt(s, side); }
      if (i % 6 === 5) yield;
    }
    // corner square, plus whatever closes its dead ends
    put('corner', L, 0, 0, r.int(0, 3) * PI / 2); const open = { L: seg.end !== 'R', R: seg.end !== 'L' };
    for (const [side, yaw, sx, ss2] of [['F', PI / 2, 0, 1], ['L', PI, -1, 0], ['R', 0, 1, 0]]) { if (side !== 'F' && open[side]) continue; const at = (nm, along, off, y, k) => side === 'F' ? put(nm, L + HALF + off, along, y, yaw, k) : put(nm, L + along, sx * (HALF + off), y, yaw, k);
      if (Z === 'causeway') { at('ruin' + r.int(0, 1), 0, 0.1, 0); at('body', side === 'F' ? 0 : 0, -HALF, 0); if (side === 'F') for (const q of [-1, 1]) at('pier', q * 3.2, 0.7, 0.02, 1); }
      else { for (const q of [-2, 2]) { at('wall' + r.int(0, 2), q, 0.24, 0); at('slab', q, 0.24, 0); } if (side === 'F' && has('face')) put('face', L + HALF + (Z === 'canyon' ? 1.65 : 2.15), 0, Z === 'canyon' ? 1.7 : 0.25, 0, Z === 'canyon' ? 3.5 : 4.3); } }
    // a flame burns on the far corner of every way out, so turns can be read from far away
    for (const side of ['L', 'R']) if (open[side]) { const x = (side === 'L' ? -1 : 1) * (HALF - 0.28), s = L + HALF - 0.28; put(has('brazier') ? 'brazier' : 'stump0', s, x, -0.02, side === 'L' ? 0.6 : -0.6, has('brazier') ? 1.35 : 0.75); this.fire(S, s, x, 1.02, 1.15); }
    yield;
    // --- obstacles
    for (const f of seg.features) {
      const it = []; const add = (...a) => { const q = put(...a); if (q) it.push(q); return q; };
      if (f.kind === 'log') { add('log', f.s, 0, 0.34, PI / 2 * 0 + (r() - 0.5) * 0.12, [2.05, 2.5, 2.3], r() * 0.3, 0); for (const q of [-1, 1]) add('rock' + r.int(0, 2), f.s + (r() - 0.5) * 0.5, q * 2.75, -0.1, r() * 6, 0.45); }
      if (f.kind === 'wall') { if (has('wallblock')) add('wallblock', f.s, 0, -0.06, (r() < 0.5 ? 0 : PI) + (r() - 0.5) * 0.06, 1); else add('low' + (f.var || 0), f.s, 0, 0, 0); add('rub' + r.int(0, 1), f.s - 0.9, r() * 3 - 1.5, 0, r() * 6, 0.6); }
      if (f.kind === 'beam') { if (f.var && has('log2')) { add('log2', f.s, 0.1, 1.75, (r() - 0.5) * 0.14 + (r() < 0.5 ? 0 : PI), [1.75, 1.05, 1.25], 0, 0); for (const q of [-1, 1]) { add('rock4', f.s, q * 3.1, -0.15, r() * 6, [0.85, 1.35, 0.85]); add('vine' + r.int(0, 2), f.s + 0.15, q * 1.2, 1.7, 0, [1, 0.55, 1]); } } else { add('beam' + (r() < 0.5 ? 0 : 1), f.s, 0, 0, 0); for (let q = 0; q < 3; q++) add('vine' + r.int(0, 2), f.s - 0.42, -2 + q * 1.9 + r() * 0.5, 1.95, PI * 0, [1, 0.62 + r() * 0.25, 1]); } }
      if (f.kind === 'fire') { for (const q of [-1, 1]) { if (has('face')) { add('face', f.s, q * 3.92, 0.42, -q * PI / 2 + PI * 0, 1.75); add('stump0', f.s, q * 3.4, -0.75, 0, [1.35, 0.8, 1.35]); } else add('stump' + r.int(0, 1), f.s, q * 2.95, 0, 0, [1, 1.2, 1]); } f.jets = []; for (const [y, rx, h] of [[1.42, 0, 1.25], [1.42, PI / 2, 1.1], [1.55, 0.6, 1.1]]) add('jet', f.s, 0, y, 0, [5.3, h, 1], rx); const w = toWorld(seg, f.s, 0); const fr = { x: w.x, y: 1.4, z: w.z, k: 2.1, seg: seg.id }; this.fires.push(fr); S.fires.push(fr); }
      if (f.kind === 'block') for (const l of f.lanes) { const v = r.int(0, 2); if (v < 2) add('stump' + v, f.s, l * LANE, -0.02, r() * 6, [1.0, 0.95 + r() * 0.2, 1.0]); else add('rock4', f.s, l * LANE, -0.12, r() * 6, [0.72, 0.95, 0.82]); add('rub' + r.int(0, 1), f.s - 0.3, l * LANE, 0, r() * 6, 0.8); }
      S.obj.set(f.id, it);
    }
    for (const c of seg.coins) { c.h = put('coin', c.s, c.x, c.y, 0, 1); c.w = toWorld(seg, c.s, c.x); c.S = S; } for (const q of seg.items) { q.h = put(has('idol') ? 'idol' : 'coin', q.s, q.x, q.y, 0, has('idol') ? 0.75 : 2); q.w = toWorld(seg, q.s, q.x); }
    yield;
    // --- land beside the road
    const spot = (minA, maxA, pw = 1) => { const side = r() < 0.5 ? -1 : 1, x = side * (HALF + minA + Math.pow(r(), pw) * (maxA - minA)), [a, b] = this.span(seg, x); if (b - a < 2) return null; const s = lerp(a + 1, b - 1, r()), w = toWorld(seg, s, x); return { s, x, side, a: Math.abs(x) - HALF, y: Z === 'causeway' ? 0 : this.ground(seg, x, w.x, w.z), hole: (() => { const i = Math.floor((s - HALF) / PIECE); return i >= 0 && i < n && kind[i] !== 'f'; })() }; };
    if (Z !== 'causeway') for (const side of [-1, 1]) { yield; this.land(S, side); }
    yield;
    // crowns stay off every road: [reach, lowest leaf, highest leaf] of each tree, at size 1
    const CROWN = { A: [10, 14, 29.5], B: [8.5, 6.6, 22.4], C: [16, 17.4, 34], D: [6, 2.5, 14.1] }, roads = this.course ? [...this.course.live.values()] : [seg];
    const road = (q) => { const w = toWorld(seg, q.s, q.x); let m = 1e9; for (const o of roads) { const f = FWD[o.h], dx = w.x - o.x, dz = w.z - o.z, t = clamp(dx * f[0] + dz * f[1], 0, o.len); m = Math.min(m, Math.hypot(dx - f[0] * t, dz - f[1] * t)); } return m; };
    const blocks = (q, t, k, y) => { const c = CROWN[t]; return y + c[1] * k < 7.5 && y + c[2] * k > -1.5 && road(q) < c[0] * k * 0.9 + HALF; };
    const tree = (q, t, k, y) => { if (blocks(q, t, k, y)) return; const yaw = r() * 6.28; put('bark' + t, q.s, q.x, y, yaw, k); put('leaf' + t, q.s, q.x, y, yaw, k); };
    const D = this.quality === 'low' ? 0.5 : 1, area = L / 60;
    if (Z === 'causeway') {
      for (let k = 0; k < 26 * area; k++) { const q = spot(10.5, 42, 0.9); if (q) { const t = r.pick(['A', 'C', 'C', 'B']), sc = 1.35 + r() * 0.5; tree(q, t, sc, -26 - r() * 5 - (q.a < 13 ? 0 : r() * 6)); } if (k % 6 === 5) yield; }
      for (let k = 0; k < 20 * area; k++) { const q = spot(6, 46, 0.8); if (q) { const t = r.pick(['A', 'C', 'B']), k = 1.25 + r() * 0.35; let y = -47 + r() * 7 + q.a * 0.16; if (blocks(q, t, k, y)) y = -2 - CROWN[t][2] * k; put('leaf' + t, q.s, q.x, y, r() * 6.28, k); } }
      for (let i = 2; i < n - 2; i += 4) { if (cor.has(i) && kind[i] !== 'f') continue; for (const side of [-1, 1]) if (r() < 0.8) { put('pier', pc(i), side * (HALF + 0.95), 0.02, 0, 1); const lost = r() < 0.25; if (has('column')) put('column', pc(i), side * (HALF + 0.98), lost ? -1.6 : 0, r.int(0, 3) * PI / 2, 4.6); else put('stump' + r.int(0, 1), pc(i), side * (HALF + 0.95), 0, 0, [1, 1.9, 1]); if (!lost && r() < 0.6) put('vine' + r.int(0, 2), pc(i) - 0.62, side * (HALF + 0.95), 4.2, 0, [0.8, 2.6, 1]); } }
      for (let k = 0; k < 9 * D; k++) { const side = r() < 0.5 ? -1 : 1, s = r() * (L - 8) + 4; put('fern' + r.int(0, 3), s, side * (HALF + 0.42), 0.0, r() * 6, 0.7 + r() * 0.5); }
    } else {
      const canyon = Z === 'canyon'; for (let k = 0; k < (canyon ? 10 : 24) * area; k++) { const q = spot(canyon ? 4 : 2.9, 27, 1.15); if (q) { const t = q.a < 5 ? r.pick(['D', 'D', 'A']) : r.pick(['A', 'B', 'C', 'D', 'B']); if (t === 'D' || q.a > 4.2) tree(q, t, 0.8 + r() * 0.45, q.y - 0.2); } if (k % 6 === 5) yield; }
      for (let k = 0; k < (canyon ? 44 : 150) * area * D; k++) { const q = spot(canyon ? 2.2 : 0.9, canyon ? 12 : 17, 1.5); if (q && !(q.hole && q.a < 1.2)) put('bush' + r.int(0, 3), q.s, q.x, q.y - 0.12, r() * 6, 0.8 + r() * 0.9 + Math.min(1.1, q.a * 0.13)); if (k % 24 === 23) yield; }
      const plants = (canyon ? 26 : 260) * area * D; for (let k = 0; k < plants; k++) { const q = canyon ? null : spot(0.12, 8, 2.2); if (q && !(q.hole && q.a < 0.6)) { const t = r(); if (t < 0.46) put('fern' + r.int(0, 3), q.s, q.x, q.y - 0.03, r() * 6, 1.1 + r() * 1.3); else if (t < 0.62) put('anth' + r.int(0, 2), q.s, q.x, q.y - 0.03, r() * 6, 0.9 + r() * 0.9); else if (t < 0.78) put('cala' + r.int(0, 2), q.s, q.x, q.y - 0.03, r() * 6, 1.2 + r() * 0.9); else if (t < 0.88) put('weed' + r.int(0, 2), q.s, q.x, q.y - 0.02, r() * 6, 2.2 + r() * 1.5); else if (t < 0.95) put('pach' + r.int(0, 1), q.s, q.x, q.y - 0.1, r() * 6, 0.9 + r() * 0.8); else put('rock' + r.int(0, 4), q.s, q.x + q.side * 0.4, q.y - 0.18, r() * 6, 0.5 + r() * 0.7); } if (k % 24 === 23) yield; }
      if (canyon) {
        for (let k = 0; k < plants; k++) { const side = r() < 0.5 ? -1 : 1, i = r.int(0, n - 1); if (kind[i] !== 'f') continue; put(r() < 0.75 ? 'fern' + r.int(0, 3) : 'anth' + r.int(0, 2), pc(i) + r() * 3 - 1.5, side * (HALF - 0.05 - r() * 0.12), 0, r() * 6, 0.55 + r() * 0.5); }
        for (let i = 0; i < n; i++) for (const side of [-1, 1]) { if (r() < 0.55) put('vine' + r.int(0, 2), pc(i) + r() * 3 - 1.5, side * (HALF - 0.12), 6 + r() * 0.4, -side * PI / 2, [1.2, 2 + r() * 3.2, 1]); if (r() < 0.3) { const [a, b] = this.span(seg, side * 9), s = pc(i); if (s > a + 3 && s < b - 3) put(r.pick(['rf1', 'rf2', 'cl']), s, side * (HALF + 3.4 + r()), 3.6, (side > 0 ? -PI / 2 : PI / 2) + (r() - 0.5) * 0.5, 1.2 + r() * 0.6); } }
        for (let i = 2; i < n - 2; i += 5) if (kind[i] === 'f' && !cor.has(i)) for (const side of [-1, 1]) if (r() < 0.62) { put(has('brazier') ? 'brazier' : 'stump1', pc(i), side * (HALF - 0.32), -0.03, -side * PI / 2, has('brazier') ? 1.15 : 0.7); this.fire(S, pc(i), side * (HALF - 0.32), 0.87, 0.95); }
      } else {
        for (let i = 3; i < n - 3; i += 5) for (const side of [-1, 1]) if (r() < 0.42 && has('column')) { const lean = r() < 0.4 ? (r() - 0.5) * 0.35 : 0; put('column', pc(i), side * (HALF + 0.95), -0.25, r.int(0, 3) * PI / 2, 4.3, lean, lean * 0.6); if (r() < 0.7) put('vine' + r.int(0, 2), pc(i) - 0.62, side * (HALF + 0.95), 3.8, 0, [0.8, 2.3, 1]); }
        if (has('face') && r() < 0.6) { const q = spot(3.4, 5.5); if (q) put('face', q.s, q.x, q.y - 0.6, -q.side * 1.1, 3.4, 0.08, 0.1); }
      }
    }
    if (has('arch')) for (const i of [r.int(3, 6), r.int(n - 8, n - 5)]) if (kind[i] === 'f' && !cor.has(i) && r() < 0.75) { if (Z !== 'canyon') { put('arch', pc(i), 0, -0.2, 0, 10.6); if (Z === 'causeway') for (const q of [-1, 1]) put('pier', pc(i), q * 4.1, 0, 0, [1.35, 1, 1.35]); } }
  }
  land(S, side) {
    const seg = S.seg, W = 34, nx = 26, ns = Math.ceil(seg.len / 1.6), pos = [], idx = [], u = [], K = nx + 1; const A = (j) => (j === 0 ? 0 : Math.pow(j / nx, 1.7) * W);
    for (let i = 0; i <= ns; i++) for (let j = 0; j <= nx; j++) { const x = side * (HALF + A(j)), [a, b] = this.span(seg, x), s = lerp(a, b, i / ns), w = toWorld(seg, s, x); let y = this.ground(seg, x, w.x, w.z); if (j === nx) y -= 3; pos.push(w.x, y, w.z); }
    const flip = side < 0; for (let i = 0; i < ns; i++) for (let j = 0; j < nx; j++) { const a = i * K + j, b = a + 1, c = a + K, d = c + 1; if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
    const mk = (p, ix, m) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); const me = new THREE.Mesh(g, m); me.receiveShadow = true; me.castShadow = false; this.scene.add(me); S.meshes.push(me); return me; };
    mk(pos, idx, this.M.terrain);
    // the cut face below the road edge: seen inside gaps, and where the land ends
    const wall = (line, out) => { const p = [], ix = [], n = line.length, R = 13; for (let i = 0; i < n; i++) for (let k = 0; k < R; k++) { const q = line[i], d = Math.pow(k / (R - 1), 1.9) * 58, nn = k ? (noise3(q[0] * 0.7, d * 0.7, q[2] * 0.7) - 0.45) * 0.9 : 0; p.push(q[0] + out[0] * nn, q[1] - d, q[2] + out[1] * nn); } for (let i = 0; i < n - 1; i++) for (let k = 0; k < R - 1; k++) { const a = i * R + k, b = a + R; ix.push(a, a + 1, b, b, a + 1, b + 1); } return mk(p, ix, this.M.cliff2 || (this.M.cliff2 = (() => { const m = this.M.cliff.clone(); m.onBeforeCompile = this.M.cliff.onBeforeCompile; m.customProgramCacheKey = this.M.cliff.customProgramCacheKey; m.defines = this.M.cliff.defines; m.side = THREE.DoubleSide; return m; })())); };
    const g = (i, j) => { const k = (i * K + j) * 3; return [pos[k], pos[k + 1], pos[k + 2]]; }, r = FWD[(seg.h + 1) & 3], f = FWD[seg.h];
    const inner = []; for (let i = 0; i <= ns; i++) inner.push(g(i, 0)); wall(inner, [-r[0] * side, -r[1] * side]);
    const e0 = [], e1 = []; for (let j = 0; j <= nx; j++) { e0.push(g(0, j)); e1.push(g(ns, j)); } wall(e0, [-f[0], -f[1]]); wall(e1, [f[0], f[1]]);
  }
  coinSpin(run, dt) { // coins and relics turn slowly; pulled coins fly to the runner
    const t = this.time, c = Math.cos(t * 2.6), s = Math.sin(t * 2.6), R = run && run.world;
    for (const S of this.segs.values()) { for (const q of S.seg.coins) { if (!q.h || q.h.i < 0) continue; if (!q.on) { q.h.p.del(q.h); continue; } const e = q.h.e, ph = q.s * 0.25, cc = Math.cos(t * 2.6 + ph), sn = Math.sin(t * 2.6 + ph); e[0] = cc; e[2] = -sn; e[8] = sn; e[10] = cc; let y = q.y + Math.sin(t * 2 + q.s) * 0.04; if (q.pull && R) { const k = q.pull * q.pull; e[12] = lerp(q.w.x, R.x, k); e[14] = lerp(q.w.z, R.z, k); y = lerp(y, R.y + 1, k); } e[13] = y; q.h.x = e[12]; q.h.z = e[14]; }
      for (const q of S.seg.items) { if (!q.h || q.h.i < 0) continue; if (!q.on) { q.h.p.del(q.h); continue; } const e = q.h.e, k = 0.75; e[0] = c * k; e[2] = -s * k; e[8] = s * k; e[10] = c * k; e[13] = q.y - 0.4 + Math.sin(t * 2) * 0.08; } }
  }
  smash(seg, f) { const S = this.segs.get(seg.id); if (!S) return; for (const it of S.obj.get(f.id) || []) it.p.del(it); }
  setQuality(q) { this.quality = q; this.post.setQuality(q); const z = q === 'high' ? 2048 : q === 'medium' ? 1536 : 1024; this.key.shadow.mapSize.set(z, z); if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; } }
  setSize(w, h, css) { this.w = w; this.h = h; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.post.setSize(w, h); }
  frame(dt, focus) {
    this.time += dt; this.u.uTime.value = this.time; const cam = this.camera, r = this.renderer; cam.updateMatrixWorld();
    const f = this.fv || (this.fv = new V()), pl = this.pl || (this.pl = [new V(), new V()]); cam.getWorldDirection(f); const flat = Math.hypot(f.x, f.z) || 1, fx = f.x / flat, fz = f.z / flat, half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect) + 0.06, c = Math.cos(half), s = Math.sin(half);
    pl[0].set(fx * s - fz * c * 1, 0, fz * s + fx * c * 1); pl[1].set(fx * s + fz * c, 0, fz * s - fx * c); for (const k in this.pools) this.pools[k].cull(cam.position, f, pl);
    // shadows cover the stretch in front of the runner; the light moves in whole shadow pixels so edges do not crawl
    const k = this.key, T = this.st || (this.st = new V()); T.copy(focus).addScaledVector(f, 24); const px = 84 / k.shadow.mapSize.x, bx = this.bx || (this.bx = new V().crossVectors(new V(0, 1, 0), SUN).normalize()), by = this.by || (this.by = new V().crossVectors(SUN, bx).normalize()); const a = Math.round(T.dot(bx) / px) * px - T.dot(bx), b = Math.round(T.dot(by) / px) * px - T.dot(by); T.addScaledVector(bx, a).addScaledVector(by, b); k.target.position.copy(T); k.position.copy(SUN).multiplyScalar(95).add(T); k.target.updateMatrixWorld();
    // nearest flames light the stone
    const near = this.fires.map((q) => [(q.x - focus.x) ** 2 + (q.z - focus.z) ** 2 - ((q.x - focus.x) * fx + (q.z - focus.z) * fz > 0 ? 60 : 0), q]).sort((p, q) => p[0] - q[0]), fg = this.post.fog.uniforms;
    for (let i = 0; i < 5; i++) { const q = near[i] && near[i][0] < 5000 ? near[i][1] : null, fl = q ? 0.82 + 0.18 * Math.sin(this.time * 17 + q.x) * Math.sin(this.time * 11.3 + q.z) : 0; if (i < 3) { const l = this.fireLights[i]; l.intensity = q ? 26 * q.k * fl : 0; if (q) l.position.set(q.x, q.y + 0.35, q.z); } fg.pDist.value[i] = 7; if (q) { fg.pPos.value[i].set(q.x, q.y + 0.2, q.z); fg.pCol.value[i].setRGB(9 * q.k * fl, 3.6 * q.k * fl, 1.1 * q.k * fl); } else { fg.pPos.value[i].set(0, -99, 0); fg.pCol.value[i].setRGB(0, 0, 0); } }
    fg.time.value = this.time; this.post.final.uniforms.time.value = this.time; if (this.skip) return;
    r.info.reset(); r.setRenderTarget(this.post.main); r.clear(); r.render(this.scene, cam); this.stats = { calls: r.info.render.calls, tris: r.info.render.triangles }; this.post.render(cam, k);
  }
}
