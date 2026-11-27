import * as THREE from 'three';
import { clamp, lerp, hashStr } from '../util.js';

// Natural tones only. Hair stays in dark-to-mid browns/blacks so nothing reads as grey or white under the sun.
const SKIN = ['#f0cdb0', '#e5b58f', '#d39e78', '#b98159', '#9a6542', '#7a4c2e', '#5a361f'];
const HAIR = ['#120d0a', '#1b130e', '#251a12', '#2f2116', '#3b2919', '#4a321d', '#5e4024'];
const BOOTS = ['#141414', '#f2f2f2', '#ff6a1a', '#18c8da', '#d9f23a', '#ff2a6a', '#2a62ff', '#c9a227'];

// ---------------------------------------------------------------- skeleton
// Local +z is forward, local -x is the player's right. Lengths in metres at scale 1.
const BONE_DEF = [
  ['root', -1, [0, 0, 0]],
  ['pelvis', 0, [0, 0.95, 0]],
  ['spine', 1, [0, 0.05, 0]],
  ['chest', 2, [0, 0.27, 0]],
  ['neck', 3, [0, 0.29, 0]],
  ['head', 4, [0, 0.12, 0]],
  ['hipR', 1, [-0.1, -0.06, 0]],
  ['kneeR', 6, [0, -0.445, 0]],
  ['ankleR', 7, [0, -0.43, 0]],
  ['hipL', 1, [0.1, -0.06, 0]],
  ['kneeL', 9, [0, -0.445, 0]],
  ['ankleL', 10, [0, -0.43, 0]],
  ['shR', 3, [-0.205, 0.235, 0]],
  ['elR', 12, [0, -0.285, 0]],
  ['handR', 13, [0, -0.255, 0]],
  ['shL', 3, [0.205, 0.235, 0]],
  ['elL', 15, [0, -0.285, 0]],
  ['handL', 16, [0, -0.255, 0]],
];
const BI = Object.fromEntries(BONE_DEF.map((b, i) => [b[0], i]));
const BIND = (() => {   // bind-pose world positions
  const w = [];
  BONE_DEF.forEach(([, parent, p], i) => {
    const pw = parent < 0 ? [0, 0, 0] : w[parent];
    w[i] = [pw[0] + p[0], pw[1] + p[1], pw[2] + p[2]];
  });
  return w;
})();

// ---------------------------------------------------------------- geometry assembly
class Builder {
  constructor(withUV) { this.pos = []; this.nor = []; this.col = []; this.uv = []; this.si = []; this.sw = []; this.idx = []; this.withUV = withUV; }
  // weightFn(localY in [0..1] along part height) -> [[bone, w], ...]
  add(geo, m, color, bones, weightFn) {
    const g = geo.index ? geo : geo;
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    const base = this.pos.length / 3;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3(), nn = new THREE.Vector3();
    g.computeBoundingBox();
    const y0 = g.boundingBox.min.y, y1 = g.boundingBox.max.y;
    const c = new THREE.Color(color || '#ffffff');
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const ly = (v.y - y0) / ((y1 - y0) || 1);
      v.applyMatrix4(m);
      nn.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.pos.push(v.x, v.y, v.z); this.nor.push(nn.x, nn.y, nn.z);
      this.col.push(c.r, c.g, c.b);
      if (this.withUV) this.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      let ws = weightFn ? weightFn(ly, v) : [[bones, 1]];
      const s4 = [0, 0, 0, 0], w4 = [0, 0, 0, 0];
      ws.slice(0, 4).forEach(([b, w], k) => { s4[k] = BI[b]; w4[k] = w; });
      this.si.push(...s4); this.sw.push(...w4);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.withUV) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    return g;
  }
}
const M = (x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const at = (bone, dx = 0, dy = 0, dz = 0) => { const p = BIND[BI[bone]]; return [p[0] + dx, p[1] + dy, p[2] + dz]; };

const GEO = {};
function geos() {
  if (GEO.torso) return GEO;
  GEO.torso = new THREE.CylinderGeometry(0.205, 0.158, 0.58, 22, 6, true);
  GEO.cap = new THREE.SphereGeometry(1, 16, 10);
  GEO.capsule = (r, l) => new THREE.CapsuleGeometry(r, l, 5, 14);
  GEO.cyl = (r0, r1, h, s = 14) => new THREE.CylinderGeometry(r0, r1, h, s, 1, false);
  GEO.head = new THREE.SphereGeometry(0.104, 22, 18);
  GEO.hairCap = (theta) => new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * theta);
  GEO.curl = new THREE.IcosahedronGeometry(1, 2);
  GEO.ring = new THREE.TorusGeometry(0.075, 0.018, 8, 18);
  return GEO;
}

// ---------------------------------------------------------------- textures
function shirtTexture(kit, num, name, gk, ref) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  const base = ref ? '#151515' : gk ? kit.gkShirt : kit.shirt;
  x.fillStyle = base; x.fillRect(0, 0, 512, 256);
  if (!gk && !ref && kit.stripes) {
    const n = 10, w = 512 / n;
    for (let i = 0; i < n; i++) { x.fillStyle = i % 2 ? kit.shirt2 : kit.shirt; x.fillRect(i * w + w / 2, 0, w + 0.5, 256); }
  }
  if (!gk && !ref && !kit.stripes) {
    // side panels / trim
    x.fillStyle = kit.collar; x.fillRect(118, 30, 5, 226); x.fillRect(389, 30, 5, 226);
  }
  // hem + subtle fabric shading
  const gr = x.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, 'rgba(255,255,255,0.06)'); gr.addColorStop(1, 'rgba(0,0,0,0.12)');
  x.fillStyle = gr; x.fillRect(0, 0, 512, 256);
  if (ref) { x.fillStyle = '#e8e23a'; x.fillRect(0, 0, 512, 10); return tex(c); }
  if (kit.plain) { x.fillStyle = '#e9e9e9'; x.beginPath(); x.moveTo(-30, 0); x.lineTo(30, 0); x.lineTo(0, 70); x.fill(); x.beginPath(); x.moveTo(482, 0); x.lineTo(542, 0); x.lineTo(512, 70); x.fill(); return tex(c); }
  x.fillStyle = gk ? 'rgba(0,0,0,0.3)' : kit.collar; x.fillRect(0, 0, 512, 9);
  // original club badge: a plain roundel in the club colours (no real crest)
  if (!gk) {
    const bx = 44, by = 66, r = 13;
    x.save(); x.beginPath(); x.arc(bx, by, r, 0, Math.PI * 2); x.clip();
    x.fillStyle = kit.badge1 || kit.ui2; x.fillRect(bx - r, by - r, r * 2, r * 2);
    x.fillStyle = kit.badge2 || kit.ui; x.beginPath(); x.moveTo(bx - r, by + r); x.lineTo(bx + r, by - r); x.lineTo(bx + r, by + r); x.fill();
    x.restore();
    x.strokeStyle = kit.num; x.lineWidth = 2.5; x.beginPath(); x.arc(bx, by, r, 0, Math.PI * 2); x.stroke();
  }
  const col = gk ? kit.gkNum : kit.num;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '900 112px "Arial Black", Impact, sans-serif';
  x.lineWidth = 7; x.strokeStyle = 'rgba(0,0,0,0.35)';
  x.strokeText(String(num), 256, 128);
  x.fillStyle = col; x.fillText(String(num), 256, 128);
  x.font = '800 21px Arial, sans-serif';
  const parts = name.split(' ');
  let surname = parts.slice(-1)[0];
  if (/^jr\.?$/i.test(surname) && parts.length > 1) surname = parts[parts.length - 2] + ' JR';
  surname = surname.toUpperCase().replace('.', '');
  x.fillText(surname.length > 12 ? surname.slice(0, 12) : surname, 256, 50);
  x.font = '900 30px "Arial Black", Impact, sans-serif';
  x.fillText(String(num), 470, 92);
  return tex(c);
}
function tex(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- model
// ---------------------------------------------------------------- lofted anatomy
// Rings stacked top -> bottom. Each station: y, rx (half width), rz (half depth), optional dx/dz offsets, n = superellipse exponent.
function loftV(st, segs, x0, z0) {
  const pos = [], uv = [], idx = [];
  const S = st.length, y0 = st[S - 1].y, y1 = st[0].y;
  for (let i = 0; i < S; i++) {
    const s = st[i], n = s.n || 2;
    for (let j = 0; j <= segs; j++) {
      const th = j / segs * Math.PI * 2;
      let sn = Math.sin(th), cs = Math.cos(th);
      if (n !== 2) { sn = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n); cs = Math.sign(cs) * Math.pow(Math.abs(cs), 2 / n); }
      const bulge = cs > 0 ? (s.front || 0) * cs : (s.back || 0) * -cs;
      pos.push(x0 + (s.dx || 0) + sn * s.rx, s.y, z0 + (s.dz || 0) + cs * (s.rz + bulge));
      uv.push(j / segs, (s.y - y0) / ((y1 - y0) || 1));
    }
  }
  for (let i = 0; i < S - 1; i++) for (let j = 0; j < segs; j++) {
    const a = i * (segs + 1) + j, b = a + segs + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return finish(pos, uv, idx, S, segs);
}
// Rings stacked along +z (heel -> toe) for boots
function loftZ(st, segs, x0) {
  const pos = [], uv = [], idx = [];
  const S = st.length;
  for (let i = 0; i < S; i++) {
    const s = st[i];
    for (let j = 0; j <= segs; j++) {
      const th = j / segs * Math.PI * 2;
      const yy = Math.cos(th) * s.ry;
      pos.push(x0 + Math.sin(th) * s.rx, s.yc + (yy < 0 ? yy * 0.55 : yy), s.z);   // flatter sole
      uv.push(j / segs, i / (S - 1));
    }
  }
  for (let i = 0; i < S - 1; i++) for (let j = 0; j < segs; j++) {
    const a = i * (segs + 1) + j, b = a + segs + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  // end caps
  for (const [i, flip] of [[0, true], [S - 1, false]]) {
    const c = pos.length / 3; const s = st[i];
    pos.push(x0, s.yc, s.z); uv.push(0.5, 0.5);
    for (let j = 0; j < segs; j++) { const a = i * (segs + 1) + j; if (flip) idx.push(c, a, a + 1); else idx.push(c, a + 1, a); }
  }
  return finish(pos, uv, idx, 0, segs);
}
function finish(pos, uv, idx, S, segs) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (S) {   // weld the seam normals
    const n = g.attributes.normal;
    for (let i = 0; i < S; i++) {
      const a = i * (segs + 1), b = a + segs;
      const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
      n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
    }
  }
  return g;
}
// smooth skin weights down a bone chain: each joint blends the bone above into the bone below over +/- h metres
function chain(js) {
  return (ly, v) => {
    const y = v.y;
    for (const j of js) {
      if (y > j.y + j.h) return [[j.a, 1]];
      if (y >= j.y - j.h) { const t = (j.y + j.h - y) / (2 * j.h), s = t * t * (3 - 2 * t); return [[j.a, 1 - s], [j.b, s]]; }
    }
    return [[js[js.length - 1].b, 1]];
  };
}
const ST = (y, rx, rz, o = {}) => Object.assign({ y, rx, rz }, o);

export function buildModel(opts) {
  const G = geos();
  const { num = 0, name = '', gk = false, ref = false, coach = false } = opts;
  let kit = opts.kit;
  if (coach) kit = { shirt: '#1e2433', shirt2: '#1e2433', sleeve: '#1e2433', collar: '#e9e9e9', shorts: '#1e2433', socks: '#1e2433', sockTop: '#1e2433', num: '#1e2433', ui: '#1e2433', ui2: '#1e2433', stripes: false, plain: true };
  const h = hashStr(name || 'x' + num);
  const skin = SKIN[h % SKIN.length];
  const hair = HAIR[(h >>> 4) % HAIR.length];
  const hairStyle = (h >>> 9) % 6;
  const boot = ref || coach ? '#111111' : BOOTS[(h >>> 13) % BOOTS.length];
  const sleeve = ref ? '#151515' : gk ? kit.gkShirt : kit.sleeve;
  const shorts = ref ? '#151515' : gk ? kit.gkShorts : kit.shorts;
  const socks = ref ? '#151515' : gk ? kit.gkSocks : kit.socks;
  const sockTop = ref ? '#e8e23a' : gk ? kit.gkSocks : kit.sockTop;
  const collar = ref ? '#e8e23a' : gk ? '#222222' : kit.collar;
  const longSleeves = gk || coach;
  const height = ref || coach ? 0.98 : 0.96 + ((h >>> 17) % 9) * 0.012;   // ~1.74 m to ~1.92 m
  const b = 0.94 + ((h >>> 21) % 7) * 0.02;                                  // build
  const body = new Builder(false);
  const shirt = new Builder(true);
  const I = new THREE.Matrix4();

  // ---- legs: shaped thigh, knee, calf, ankle; shorts and socks are separate shells over the skin
  for (const [s, sx] of [['R', -1], ['L', 1]]) {
    const x0 = sx * 0.1;
    const legW = chain([{ y: 0.92, h: 0.05, a: 'pelvis', b: 'hip' + s }, { y: 0.445, h: 0.06, a: 'hip' + s, b: 'knee' + s }, { y: 0.03, h: 0.03, a: 'knee' + s, b: 'ankle' + s }]);
    body.add(loftV([
      ST(0.93, 0.086 * b, 0.09 * b), ST(0.84, 0.084 * b, 0.088 * b, { front: 0.006 }), ST(0.74, 0.077 * b, 0.081 * b, { front: 0.008 }), ST(0.64, 0.068 * b, 0.071 * b, { front: 0.006 }),
      ST(0.55, 0.059 * b, 0.062 * b), ST(0.48, 0.054, 0.057, { dz: 0.004 }), ST(0.43, 0.055, 0.057, { dz: -0.002 }), ST(0.36, 0.058, 0.062, { dz: -0.006, back: 0.01 }),
      ST(0.28, 0.053, 0.056, { dz: -0.006, back: 0.006 }), ST(0.19, 0.043, 0.045), ST(0.11, 0.034, 0.036), ST(0.05, 0.032, 0.034),
    ], 18, x0, 0), I, skin, null, legW);
    // shorts leg (slight flare at the hem)
    body.add(loftV([ST(0.95, 0.094 * b, 0.1 * b), ST(0.9, 0.099 * b, 0.105 * b), ST(0.81, 0.1 * b, 0.104 * b), ST(0.735, 0.1 * b, 0.103 * b)], 18, x0 + sx * 0.003, 0), I, shorts, null, legW);
    // socks over the shin + band
    body.add(loftV([ST(0.43, 0.06, 0.062, { dz: -0.003 }), ST(0.36, 0.063, 0.067, { dz: -0.006, back: 0.01 }), ST(0.28, 0.058, 0.061, { dz: -0.006, back: 0.006 }), ST(0.19, 0.048, 0.05), ST(0.11, 0.039, 0.041), ST(0.05, 0.037, 0.039)], 18, x0, 0), I, socks, null, legW);
    body.add(loftV([ST(0.445, 0.062, 0.064), ST(0.4, 0.063, 0.066, { dz: -0.004 })], 18, x0, 0), I, sockTop, null, legW);
    // boot: heel -> toe
    body.add(loftZ([
      { z: -0.075, rx: 0.034, ry: 0.034, yc: 0.052 }, { z: -0.05, rx: 0.043, ry: 0.048, yc: 0.05 }, { z: 0.0, rx: 0.046, ry: 0.048, yc: 0.045 },
      { z: 0.06, rx: 0.048, ry: 0.038, yc: 0.036 }, { z: 0.115, rx: 0.042, ry: 0.028, yc: 0.028 }, { z: 0.155, rx: 0.026, ry: 0.018, yc: 0.022 },
    ], 16, x0), I, boot, 'ankle' + s, () => [['ankle' + s, 1]]);
  }
  // ---- pelvis / seat of the shorts
  body.add(loftV([ST(1.03, 0.146 * b, 0.098 * b, { n: 2.3 }), ST(0.97, 0.163 * b, 0.11 * b, { n: 2.3, back: 0.01 }), ST(0.9, 0.18 * b, 0.118 * b, { n: 2.3, back: 0.014 }), ST(0.86, 0.17 * b, 0.11 * b, { n: 2.3 })], 24, 0, 0),
    I, shorts, null, chain([{ y: 1.0, h: 0.04, a: 'spine', b: 'pelvis' }]));

  // ---- shirt torso: V-taper, chest, shoulder line and trapezius slope into the neck
  const torsoW = chain([{ y: 1.565, h: 0.025, a: 'neck', b: 'chest' }, { y: 1.2, h: 0.09, a: 'chest', b: 'spine' }, { y: 0.98, h: 0.04, a: 'spine', b: 'pelvis' }]);
  shirt.add(loftV([
    ST(1.585, 0.064, 0.058, { n: 2.2 }), ST(1.565, 0.11, 0.075, { n: 2.4 }), ST(1.535, 0.165 * b, 0.096 * b, { n: 2.5 }), ST(1.495, 0.19 * b, 0.112 * b, { n: 2.6 }),
    ST(1.42, 0.186 * b, 0.124 * b, { n: 2.6, front: 0.008 }), ST(1.34, 0.18 * b, 0.13 * b, { n: 2.6, front: 0.012 }), ST(1.25, 0.17 * b, 0.124 * b, { n: 2.5, front: 0.006 }),
    ST(1.16, 0.157 * b, 0.113 * b, { n: 2.4 }), ST(1.08, 0.151 * b, 0.108 * b, { n: 2.4 }), ST(1.0, 0.162 * b, 0.113 * b, { n: 2.4 }), ST(0.95, 0.186 * b, 0.126 * b, { n: 2.4, back: 0.008 }), ST(0.9, 0.206 * b, 0.133 * b, { n: 2.4, back: 0.01 }),
  ], 32, 0, 0), I, null, null, torsoW);
  // collar
  body.add(G.ring, M(0, 1.575, 0.004, 0.86, 0.86, 0.74, Math.PI / 2, 0, 0), collar, 'chest');

  // ---- arms: deltoid cap, sleeve shell, shaped upper arm and forearm, hand with thumb
  for (const [s, sx] of [['R', -1], ['L', 1]]) {
    const x0 = sx * 0.205;
    const armW = chain([{ y: 1.52, h: 0.045, a: 'chest', b: 'sh' + s }, { y: 1.22, h: 0.05, a: 'sh' + s, b: 'el' + s }, { y: 0.965, h: 0.025, a: 'el' + s, b: 'hand' + s }]);
    body.add(loftV([
      ST(1.54, 0.058 * b, 0.06 * b), ST(1.46, 0.055 * b, 0.058 * b), ST(1.38, 0.05 * b, 0.054 * b, { front: 0.006 }), ST(1.3, 0.044 * b, 0.047 * b), ST(1.235, 0.038, 0.041),
      ST(1.17, 0.042 * b, 0.044 * b, { front: 0.003 }), ST(1.09, 0.038, 0.039), ST(1.01, 0.03, 0.033), ST(0.975, 0.027, 0.031),
    ], 14, x0, 0), I, longSleeves ? sleeve : skin, null, armW);
    const sleeveEnd = longSleeves ? 0.99 : 1.33;
    body.add(loftV([ST(1.566, 0.022, 0.032, { dx: -sx * 0.03 }), ST(1.558, 0.046 * b, 0.056 * b, { dx: -sx * 0.02 }), ST(1.536, 0.064 * b, 0.07 * b, { dx: -sx * 0.008 }), ST(1.5, 0.07 * b, 0.073 * b), ST(1.47, 0.068 * b, 0.071 * b), ST(Math.max(sleeveEnd + 0.06, 1.39), 0.064 * b, 0.067 * b), ST(sleeveEnd, 0.062 * b, 0.065 * b)], 14, x0, 0), I, sleeve, null, armW);
    if (!longSleeves) body.add(loftV([ST(1.345, 0.0635 * b, 0.0665 * b), ST(1.328, 0.0635 * b, 0.0665 * b)], 14, x0, 0), I, collar, null, armW);
    const handCol = gk ? '#f3f3f3' : skin, hs = gk ? 1.25 : 1;
    body.add(G.cap, M(x0, 0.925, 0.004, 0.027 * hs, 0.052 * hs, 0.044 * hs), handCol, null, () => [['hand' + s, 1]]);
    body.add(G.cap, M(x0 - sx * 0.018, 0.94, 0.03, 0.012 * hs, 0.026 * hs, 0.012 * hs, 0.3, 0, 0), handCol, null, () => [['hand' + s, 1]]);
  }

  // ---- neck & head: jaw narrower than the cranium, chin forward
  body.add(loftV([ST(1.665, 0.047, 0.05), ST(1.6, 0.05, 0.054), ST(1.55, 0.057, 0.06)], 14, 0, 0.004), I, skin, null, chain([{ y: 1.62, h: 0.03, a: 'head', b: 'neck' }, { y: 1.56, h: 0.015, a: 'neck', b: 'chest' }]));
  const hdp = at('head');
  const headGeo = new THREE.SphereGeometry(1, 28, 20);
  {
    const p = headGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const low = Math.max(0, -y);                       // lower half -> jaw
      x *= 0.088 * (1 - 0.22 * low * low);
      z = z * 0.1 * (1 - 0.1 * low) + (z > 0 ? 0.008 * low : -0.006 * low);
      y *= y > 0 ? 0.112 : 0.122;
      if (z < -0.04 && y > 0) z *= 1.04;                  // fuller back of the head
      p.setXYZ(i, x, y, z);
    }
    headGeo.computeVertexNormals();
  }
  body.add(headGeo, M(hdp[0], hdp[1] + 0.035, hdp[2] + 0.006), skin, 'head');
  body.add(G.cap, M(hdp[0], hdp[1] + 0.03, hdp[2] + 0.104, 0.016, 0.026, 0.018), skin, 'head');                 // nose
  for (const sx of [-1, 1]) {
    body.add(G.cap, M(hdp[0] + sx * 0.088, hdp[1] + 0.03, hdp[2] - 0.004, 0.014, 0.027, 0.02), skin, 'head');      // ears
    body.add(G.cap, M(hdp[0] + sx * 0.032, hdp[1] + 0.05, hdp[2] + 0.09, 0.013, 0.008, 0.006), '#1a120c', 'head');   // eyes
    body.add(G.cap, M(hdp[0] + sx * 0.034, hdp[1] + 0.069, hdp[2] + 0.093, 0.019, 0.005, 0.007), hair, 'head');      // brows
  }
  body.add(G.cap, M(hdp[0], hdp[1] - 0.025, hdp[2] + 0.097, 0.021, 0.005, 0.006), '#6b3a2e', 'head');                // mouth
  const hy = hdp[1] + 0.05;
  if (hairStyle !== 5) {
    const theta = hairStyle === 1 ? 0.6 : 0.52;
    const sc = hairStyle === 1 ? 1.02 : hairStyle === 3 ? 1.12 : 1.065;
    body.add(G.hairCap(theta), M(hdp[0], hy, hdp[2] - 0.01, 0.092 * sc, 0.106 * sc, 0.105 * sc), hair, 'head');
    if (hairStyle === 2) body.add(G.cap, M(hdp[0], hy + 0.085, hdp[2] + 0.03, 0.066, 0.033, 0.066), hair, 'head');
    if (hairStyle === 3) for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; body.add(G.curl, M(hdp[0] + Math.cos(a) * 0.055, hy + 0.06, hdp[2] + Math.sin(a) * 0.058 - 0.01, 0.042, 0.038, 0.042), hair, 'head'); }
    if (hairStyle === 4) body.add(G.hairCap(0.64), M(hdp[0], hy - 0.012, hdp[2] - 0.028, 0.097, 0.114, 0.11), hair, 'head');
  }

  // ---- skeleton
  const bones = BONE_DEF.map(([n]) => { const bb = new THREE.Bone(); bb.name = n; return bb; });
  BONE_DEF.forEach(([, parent, p], i) => { bones[i].position.set(p[0], p[1], p[2]); if (parent >= 0) bones[parent].add(bones[i]); });
  const skeleton = new THREE.Skeleton(bones);
  const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.FrontSide });
  const shirtMat = new THREE.MeshStandardMaterial({ map: shirtTexture(kit || {}, num, name, gk, ref), roughness: 0.66, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.FrontSide });
  const bodyMesh = new THREE.SkinnedMesh(body.geometry(), bodyMat);
  const shirtMesh = new THREE.SkinnedMesh(shirt.geometry(), shirtMat);
  const root = new THREE.Group();
  const holder = new THREE.Group(); holder.scale.setScalar(height); root.add(holder);
  holder.add(bodyMesh); holder.add(shirtMesh);
  bodyMesh.add(bones[0]);
  bodyMesh.bind(skeleton);
  shirtMesh.bind(skeleton, bodyMesh.bindMatrix);
  for (const m of [bodyMesh, shirtMesh]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
  const B = Object.fromEntries(BONE_DEF.map(([n], i) => [n, bones[i]]));
  return { root, B, height, cur: idlePose(), seed: (h % 1000) / 1000 };
}

// ---------------------------------------------------------------- poses
export const POSE_KEYS = ['pY', 'pX', 'pZ', 'pRy', 'spX', 'spY', 'spZ', 'hR', 'hL', 'hRz', 'hLz', 'kR', 'kL', 'aR', 'aL', 'sR', 'sL', 'sRz', 'sLz', 'eR', 'eL', 'hdX', 'hdY'];
export function idlePose() {
  return { pY: 0.93, pX: 0, pZ: 0, pRy: 0, spX: 0.1, spY: 0, spZ: 0, hR: -0.12, hL: -0.08, hRz: -0.04, hLz: 0.04, kR: 0.24, kL: 0.26, aR: -0.1, aL: -0.12,
    sR: -0.08, sL: -0.12, sRz: -0.17, sLz: 0.17, eR: -0.5, eL: -0.45, hdX: -0.05, hdY: 0 };
}

function athleticIdle(o, a) {
  // ready stance: knees soft, hips back, chest over the toes, weight shifting foot to foot
  const t = a.clock || 0, sd = a.seed || 0;
  const br = Math.sin(t * 1.8 + sd) * 0.02;
  const sway = Math.sin(t * 0.55 + sd * 3);
  o.pY = 0.885 + br * 0.3; o.pX = 0.06; o.spX = 0.16 + br; o.pZ = sway * 0.03; o.pRy = sway * 0.05;
  o.hR = -0.34 - sway * 0.04; o.hL = -0.3 + sway * 0.04; o.hRz = -0.07 - sway * 0.02; o.hLz = 0.07 - sway * 0.02;
  o.kR = 0.5 + Math.max(0, sway) * 0.08; o.kL = 0.52 + Math.max(0, -sway) * 0.08;
  o.aR = -0.22; o.aL = -0.24;
  o.sR = -0.22 + br; o.sL = -0.26 + br; o.sRz = -0.24; o.sLz = 0.24; o.eR = -0.75; o.eL = -0.7;
  o.hdY = (a.look || 0) * 0.75; o.hdX = -0.12;
  if (a.relaxed && (sd * 10 | 0) % 3 === 0) {   // hands on hips when the ball is far away
    o.pY = 0.935; o.pX = 0; o.spX = 0.04; o.kR = o.kL = 0.14; o.hR = o.hL = -0.06; o.aR = o.aL = -0.05;
    o.sR = o.sL = 0.35; o.sRz = -0.78; o.sLz = 0.78; o.eR = o.eL = -1.85;
  } else if (a.relaxed) {                        // loose, but not stiff
    o.pY = 0.91; o.kR = 0.32; o.kL = 0.34; o.hR = -0.18; o.hL = -0.15; o.spX = 0.1; o.sR = o.sL = -0.08; o.eR = o.eL = -0.45;
  }
}

function locomotion(o, a) {
  const sp = a.spd || 0, sn = clamp(sp / 9.2, 0, 1);
  const lf = a.lf ?? sp, ls = a.ls ?? 0;
  const f = sp > 0.05 ? lf / sp : 1, sd = sp > 0.05 ? ls / sp : 0;
  const fa = Math.max(-0.75, f);
  const ph = a.phase, s = Math.sin(ph), c = Math.cos(ph);
  const sprint = !!a.sprint;
  let A = Math.min(1, 0.25 + sp * 0.085) * (sprint ? 1.06 : 1);
  if (sp < 0.5) A = 0.22;                       // stepping round on the spot
  const fwd = Math.abs(fa);
  o.hR = -s * A * fa - 0.06; o.hL = s * A * fa - 0.06;
  o.hRz = -0.04 + s * A * 0.5 * sd; o.hLz = 0.04 + s * A * 0.5 * sd;
  const kneeA = (0.32 + 1.35 * sn + (sprint ? 0.25 : 0)) * (0.35 + 0.65 * fwd) + 0.3 * Math.abs(sd);
  o.kR = 0.16 + kneeA * Math.max(0, c);
  o.kL = 0.16 + kneeA * Math.max(0, -c);
  o.aR = 0.12 - 0.45 * sn * Math.max(0, -c) + 0.15 * Math.max(0, c);
  o.aL = 0.12 - 0.45 * sn * Math.max(0, c) + 0.15 * Math.max(0, -c);
  const armA = (0.14 + 0.7 * sn + (sprint ? 0.25 : 0)) * (f < 0 ? -0.6 : 1);
  o.sR = s * armA - 0.05; o.sL = -s * armA - 0.05;
  o.sRz = -0.14 - 0.08 * sn - 0.12 * Math.abs(sd); o.sLz = 0.14 + 0.08 * sn + 0.12 * Math.abs(sd);
  o.eR = o.eL = -(0.45 + 1.0 * sn + (sprint ? 0.25 : 0));
  o.spX = 0.08 + 0.24 * sn * Math.max(0, f) + (sprint ? 0.12 : 0) - 0.1 * Math.max(0, -f);
  o.spY = s * (0.06 + 0.16 * sn); o.pRy = -s * (0.04 + 0.1 * sn);
  o.spZ = -sd * 0.06;
  o.pY = 0.925 - 0.035 * sn + (0.012 + 0.05 * sn) * Math.abs(s) - (sprint ? 0.02 : 0);
  o.pZ = s * 0.035 * (1 - sn);
  o.hdY = (a.look || 0) * 0.45 * (1 - sn); o.hdX = -o.spX * 0.55;
}

// Fill `o` with the target pose for an animation state.
export function computePose(anim, o) {
  const t = anim.t ?? 0;
  Object.assign(o, idlePose());
  switch (anim.type) {
    case 'run':
      locomotion(o, anim);
      if (anim.touch > 0) { o.hR -= 0.35 * anim.touch; o.kR = Math.max(0.1, o.kR - 0.4 * anim.touch); }
      break;
    case 'idle': athleticIdle(o, anim); break;
    case 'jockey': {
      locomotion(o, anim);
      o.pY = 0.85; o.kR += 0.38; o.kL += 0.38; o.hR -= 0.32; o.hL -= 0.32; o.spX = 0.28; o.aR -= 0.15; o.aL -= 0.15;
      o.sR = -0.3; o.sL = -0.3; o.sRz = -0.5; o.sLz = 0.5; o.eR = o.eL = -0.65; o.hdY = (anim.look || 0) * 0.6;
      break;
    }
    case 'gkready': {
      const s = Math.sin(anim.phase) * Math.min(1, (anim.spd || 0) / 3);
      o.pY = 0.8; o.hR = -0.42 + s * 0.3; o.hL = -0.42 - s * 0.3; o.hRz = -0.12; o.hLz = 0.12; o.kR = 0.72; o.kL = 0.72; o.aR = o.aL = -0.3; o.spX = 0.34;
      o.sR = -0.6; o.sL = -0.6; o.sRz = -0.6; o.sLz = 0.6; o.eR = o.eL = -0.6; o.hdX = -0.25; o.hdY = (anim.look || 0) * 0.6;
      break;
    }
    case 'kick': {
      const kind = anim.kind;
      if (kind === 'throw') {
        if (t < 0.4) { o.sR = o.sL = -2.9; o.eR = o.eL = -1.6 * (t / 0.4) - 0.6; o.spX = -0.2 * (t / 0.4); }
        else { const u = clamp((t - 0.4) / 0.3, 0, 1); o.sR = o.sL = lerp(-2.9, -1.4, u); o.eR = o.eL = lerp(-2.2, -0.2, u); o.spX = lerp(-0.2, 0.3, u); }
        o.hR = -0.25; o.kR = 0.3; o.hL = 0.2; o.kL = 0.15; o.sRz = -0.1; o.sLz = 0.1;
        break;
      }
      if (kind === 'gkthrow') {
        const u = clamp(t / 0.45, 0, 1);
        o.sR = lerp(0.9, -1.2, u); o.eR = -0.2; o.sL = -0.6; o.spX = 0.45; o.pY = 0.82; o.kR = 0.7; o.kL = 0.4; o.hR = -0.2; o.hL = 0.3;
        break;
      }
      const swing = kind === 'shot' ? -1.45 : kind === 'lob' ? -1.3 : -1.0;
      const wind = kind === 'shot' ? 1.0 : 0.72;
      if (t < 0.3) { const u = t / 0.3; o.hR = lerp(-0.1, wind, u); o.kR = lerp(0.25, 1.75, u); o.spY = lerp(0, 0.28, u); o.pRy = lerp(0, -0.2, u); o.aR = 0.35; }
      else if (t < 0.5) { const u = (t - 0.3) / 0.2; o.hR = lerp(wind, swing, u); o.kR = lerp(1.75, 0.05, u); o.spY = lerp(0.28, -0.2, u); o.pRy = lerp(-0.2, 0.18, u); o.aR = lerp(0.35, 0.5, u); }
      else { const u = (t - 0.5) / 0.5; o.hR = lerp(swing, -0.15, u); o.kR = lerp(0.05, 0.3, u); o.spY = lerp(-0.2, 0, u); o.pRy = lerp(0.18, 0, u); o.aR = 0.2; }
      o.hL = -0.18; o.kL = 0.38; o.aL = -0.15; o.pY = 0.9; o.hLz = 0.06;
      o.sL = -0.55; o.sLz = 0.75; o.sR = 0.4; o.sRz = -0.65; o.eR = o.eL = -0.45;
      o.spX = kind === 'lob' ? -0.12 : kind === 'shot' ? 0.16 : 0.1; o.hdX = 0.15;
      break;
    }
    case 'tackle': {
      const u = clamp(t / 0.3, 0, 1), back = clamp((t - 0.7) / 0.3, 0, 1);
      const k = u * (1 - back);
      o.hR = -1.15 * k; o.kR = lerp(0.3, 0.08, k); o.hL = 0.25 * k; o.kL = 0.3 + 0.55 * k; o.pY = 0.93 - 0.17 * k; o.spX = 0.08 + 0.18 * k;
      o.sRz = -0.6 * k - 0.15; o.sLz = 0.6 * k + 0.15; o.sR = -0.3 * k;
      break;
    }
    case 'slide': {
      const u = clamp(t / 0.12, 0, 1), up = clamp((t - 0.72) / 0.28, 0, 1), k = u * (1 - up);
      o.pX = -1.25 * k; o.pY = lerp(0.93, 0.3, k); o.spX = 0.75 * k; o.hR = -0.25 * k; o.kR = 0.05; o.hL = 0.35 * k; o.kL = 0.15 + 1.1 * k;
      o.sR = 0.7 * k; o.sL = -0.3 * k; o.sLz = 0.15 + 0.7 * k; o.sRz = -0.15 - 0.3 * k; o.eR = -0.2; o.eL = -0.5;
      break;
    }
    case 'fall': {
      const u = clamp(t / 0.22, 0, 1), up = clamp((t - 0.72) / 0.28, 0, 1), k = u * (1 - up);
      o.pX = 1.35 * k; o.pY = lerp(0.93, 0.28, k); o.spX = 0.1; o.hR = -0.1; o.hL = 0.2 * k; o.kR = 0.3 * k; o.kL = 0.6 * k;
      o.sR = -2.4 * k; o.sL = -2.2 * k; o.eR = o.eL = -0.4;
      break;
    }
    case 'stumble': { locomotion(o, anim); o.spX = 0.45; o.pY = 0.88; o.sRz = -0.75; o.sLz = 0.75; o.sR = -0.4; o.sL = 0.2; break; }
    case 'dive': {
      const side = anim.side || 1, hh = anim.h ?? 1;
      const u = clamp(t / 0.32, 0, 1), land = clamp((t - 0.45) / 0.2, 0, 1), up = clamp((t - 0.82) / 0.18, 0, 1);
      const k = u * (1 - up);
      o.pZ = side * 1.38 * k * (hh < 0.6 ? 1.06 : 1);
      o.pY = lerp(0.93, lerp(Math.max(0.35, hh * 0.72 + 0.15), 0.3, land), k);
      o.sR = lerp(-0.5, -2.95, k); o.sL = lerp(-0.5, -2.95, k); o.sRz = -0.15; o.sLz = 0.15; o.eR = o.eL = -0.1;
      o.hR = 0.1 * k; o.hL = -0.15 * k; o.kR = 0.15; o.kL = 0.3 * k; o.spX = 0.05;
      break;
    }
    case 'hold': { athleticIdle(o, anim); o.sR = o.sL = -1.05; o.eR = o.eL = -1.35; o.sRz = -0.15; o.sLz = 0.15; o.spX = 0.08; break; }
    case 'holdwalk': { locomotion(o, anim); o.sR = o.sL = -1.05; o.eR = o.eL = -1.35; o.sRz = -0.15; o.sLz = 0.15; break; }
    case 'throw': { o.sR = o.sL = -2.9; o.eR = o.eL = -1.3; o.sRz = -0.15; o.sLz = 0.15; o.spX = -0.05; o.kR = o.kL = 0.15; break; }
    case 'header': {
      const j = Math.sin(Math.PI * clamp(t, 0, 1));
      o.pY = 0.93 + j * 0.45; o.spX = t < 0.4 ? -0.35 : 0.45; o.hdX = t < 0.4 ? -0.3 : 0.4;
      o.sR = o.sL = -0.9; o.sRz = -0.9; o.sLz = 0.9; o.eR = o.eL = -0.5; o.kR = 0.4 + j * 0.5; o.kL = 0.2 + j * 0.3; o.hR = -0.2; o.hL = 0.1;
      break;
    }
    case 'celebrate': {
      locomotion(o, anim);
      const w = Math.sin(anim.phase * 0.5) * 0.15;
      o.sR = -2.7 + w; o.sL = -2.7 - w; o.sRz = -0.45; o.sLz = 0.45; o.eR = o.eL = -0.25; o.spX = -0.1;
      break;
    }
  }
}

export function blendPose(cur, tgt, dt, rate) {
  const k = 1 - Math.exp(-rate * dt);
  for (const key of POSE_KEYS) cur[key] += (tgt[key] - cur[key]) * k;
}

export function applyPose(m, c) {
  const B = m.B;
  B.pelvis.position.y = c.pY;
  B.pelvis.rotation.set(c.pX, c.pRy, c.pZ);
  B.spine.rotation.set(c.spX * 0.5, c.spY * 0.5, c.spZ * 0.5);
  B.chest.rotation.set(c.spX * 0.5, c.spY * 0.5, c.spZ * 0.5);
  B.neck.rotation.set(c.hdX * 0.4, c.hdY * 0.4, 0);
  B.head.rotation.set(c.hdX * 0.6, c.hdY * 0.6, 0);
  B.hipR.rotation.set(c.hR, 0, c.hRz); B.hipL.rotation.set(c.hL, 0, c.hLz);
  B.kneeR.rotation.x = c.kR; B.kneeL.rotation.x = c.kL;
  B.ankleR.rotation.x = c.aR; B.ankleL.rotation.x = c.aL;
  B.shR.rotation.set(c.sR, 0, c.sRz); B.shL.rotation.set(c.sL, 0, c.sLz);
  B.elR.rotation.x = c.eR; B.elL.rotation.x = c.eL;
}
