// test page helpers: jump to any distance, contact sheets, timing
(() => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__t = {
    async ready() { for (let i = 0; i < 300 && !(window.__game && (__game.state !== 'load' || __game.error)); i++) await wait(100); __game.fixed = true; __game.hold = true; return __game.error || __game.state; },
    warp(seed, dist, o = {}) { const G = __game; G.auto = true; G.botO = { power: false }; G.reset(seed); G.state = 'title'; G.begin(); const R = G.run; let n = 0; while (R.dist < dist && !R.dead && n++ < 1e5) { G.advance(1 / 30, true); } for (let i = 0; i < 12; i++) G.advance(1 / 60, true); G.advance(1 / 60); if (o.zone) { n = 0; while ((R.seg.zone !== o.zone || R.s < (o.s || 12)) && n++ < 6000) G.advance(1 / 30, true); } if (o.kind) { n = 0; const ok = () => R.seg.features.some((f) => f.kind === o.kind && f.on && f.a - R.s < (o.d || 12) && f.a > R.s + 1 && (o.vr == null || (f.var || 0) === o.vr)); while (!ok() && !R.dead && n++ < 9000) G.advance(1 / 60, true); } for (let i = 0; i < 2; i++) G.advance(1 / 60); return { d: Math.round(R.dist), zone: R.seg.zone, dead: R.dead, s: +R.s.toFixed(1), err: (window.__errors || []).slice(0, 3) }; },
    sheet(cols, w, h, items) { let c = document.getElementById('sheet'); if (!c) { c = document.createElement('canvas'); c.id = 'sheet'; c.style.cssText = 'position:fixed;left:0;top:0;z-index:99;opacity:1!important;width:auto;height:auto'; document.body.appendChild(c); } c.style.display = 'block'; const rows = Math.ceil(items.length / cols); c.width = cols * w; c.height = rows * h; const g = c.getContext('2d'), src = document.getElementById('c'); g.font = '13px sans-serif'; const out = items.map((f, i) => { const r = f(); const k = Math.max(w / src.width, h / src.height); g.save(); g.beginPath(); g.rect(i % cols * w, Math.floor(i / cols) * h, w, h); g.clip(); g.drawImage(src, i % cols * w + (w - src.width * k) / 2, Math.floor(i / cols) * h + (h - src.height * k) / 2, src.width * k, src.height * k); g.restore(); g.fillStyle = '#ff0'; g.fillText(typeof r === 'string' ? r : JSON.stringify(r), i % cols * w + 6, Math.floor(i / cols) * h + 16); return r; }); return out; },
    hide() { const c = document.getElementById('sheet'); if (c) c.style.display = 'none'; }
  };
})();
// close look at a body: side/back/front frames of the current motion
window.__t.look = (who, ang, dist, h) => { __game.cam = (c) => { const p = __game[who].root.position, y = __game[who].root.rotation.y + ang; c.position.set(p.x + Math.sin(y) * dist, p.y + h, p.z + Math.cos(y) * dist); c.lookAt(p.x, p.y + 0.95, p.z); c.fov = 35; c.updateProjectionMatrix(); }; };
// go to the wanted obstacle, then let go of the controls: shows each way a run can end
window.__t.die = (want, seed) => {
  const kind = { beam: 'beam', fire: 'fire', gap: 'gap', block: 'block', edge: 'narrow', caught: 'log' }[want], G = __game; __t.warp(seed, 45, kind ? { kind, d: 9 } : {}); const R = G.run; let n = 0;
  if (want === 'wallhit') while (R.seg.len - R.s > 6 && n++ < 1500) G.advance(1 / 60, true); G.auto = false; const f = kind && R.seg.features.find((q) => q.kind === kind && q.a > R.s); if (want === 'block') R.lane = f.lanes[0]; if (want === 'edge') R.lane = f.side > 0 ? -1 : 1; if (want === 'caught') R.beast = 3; n = 0; while (!R.dead && n++ < 400) G.advance(1 / 60, true); return R.dead;
};
