import * as THREE from 'three';
import { HL, HW, BALL_R } from '../constants.js';
import { clamp, damp, lerp, sgn } from '../util.js';
import { buildStadium, contactTexture, ballTexture } from './stadium.js';
import { buildModel, computePose, blendPose, applyPose, POSE_KEYS, idlePose } from './models.js';
import { nextSwitch } from '../human.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// gentle broadcast grade: vignette, a touch of contrast and warmth (linear HDR, before tone mapping)
const GradeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5; float v = 1.0 - dot(d, d) * 0.55;
      vec3 col = c.rgb * v;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 1.08);
      col *= vec3(1.03, 1.0, 0.96);
      gl_FragColor = vec4(col, c.a);
    }`,
};

const BALL_VIS = 0.15;
const GROUNDED = new Set(['run', 'idle', 'jockey', 'gkready', 'kick', 'tackle', 'stumble', 'hold', 'holdwalk', 'throw', 'celebrate']);
const _va = new THREE.Vector3(), _vb = new THREE.Vector3();
// Plant the lowest foot on the turf: bent knees otherwise leave players hovering.
function groundFeet(m, type) {
  if (!GROUNDED.has(type)) return;
  m.root.updateMatrixWorld(true);
  const ya = m.B.ankleR.getWorldPosition(_va).y, yb = m.B.ankleL.getWorldPosition(_vb).y;
  const low = Math.min(ya, yb);
  const want = 0.032 * m.height;
  m.B.pelvis.position.y += (want - low) / m.height;
}

function triTex(color) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d');
  x.beginPath(); x.moveTo(8, 10); x.lineTo(56, 10); x.lineTo(32, 54); x.closePath();
  x.fillStyle = color; x.fill(); x.lineWidth = 5; x.strokeStyle = 'rgba(0,0,0,0.75)'; x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function ringTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const x = c.getContext('2d');
  x.lineWidth = 12; x.strokeStyle = 'rgba(255,225,74,0.95)'; x.beginPath(); x.arc(64, 64, 50, 0, Math.PI * 2); x.stroke();
  x.fillStyle = 'rgba(255,225,74,0.35)'; x.beginPath(); x.arc(64, 64, 18, 0, Math.PI * 2); x.fill();
  return new THREE.CanvasTexture(c);
}

export class View {
  constructor(canvas, quality = 'high') {
    this.canvas = canvas;
    this.quality = quality;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'low' ? 1.25 : 1.5));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.07;
    r.shadowMap.enabled = true;
    r.shadowMap.type = quality === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer = r;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(29, 16 / 9, 0.5, 1600);
    this.cam = { fx: 0, fz: 0, zoom: 1, init: false, preset: 'close' };
    this.stadium = null;
    this.models = []; this.offModels = []; this.contacts = [];
    this.tmpPose = idlePose();
    this.rec = { frames: [], max: 60 * 12 };
    this.replay = null;
    this.crowdJump = 0;
    this.coaches = [];
    if (quality !== 'low') {
      try {
        const sz = r.getDrawingBufferSize(new THREE.Vector2());
        const rt = new THREE.WebGLRenderTarget(sz.x, sz.y, { type: THREE.HalfFloatType, samples: 4 });
        const comp = new EffectComposer(r, rt);
        comp.addPass(new RenderPass(this.scene, this.camera));
        this.bloom = new UnrealBloomPass(new THREE.Vector2(sz.x / 2, sz.y / 2), 0.2, 0.5, 0.9);
        comp.addPass(this.bloom);
        comp.addPass(new ShaderPass(GradeShader));
        comp.addPass(new OutputPass());
        this.composer = comp;
      } catch (e) { this.composer = null; }
    }
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    if (this.composer) { this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(w, h); }
    this.camera.aspect = w / h;
    this.camera.fov = clamp(29 * (16 / 9) / Math.max(1.2, w / h), 26, 40);
    this.camera.updateProjectionMatrix();
  }

  setGame(g) {
    this.g = g;
    const kits = g.teams.map((t) => t.def.kit);
    if (!this.stadium) {
      this.stadium = buildStadium(this.scene, this.renderer, kits, this.quality);
      this.contactTex = contactTexture();
      const ballMat = new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.45 });
      this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_VIS, 24, 16), ballMat);
      this.ball.castShadow = true;
      this.scene.add(this.ball);
      // ball pointers: ground marker under an airborne ball, landing spot, and a marker above the ball
      const flat = (map, size, opacity) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity, polygonOffset: true, polygonOffsetFactor: -4, toneMapped: false }));
        m.rotation.x = -Math.PI / 2; this.scene.add(m); return m;
      };
      const rt = ringTex();
      this.ballGround = flat(rt, 0.75, 0.9);
      this.landing = flat(rt, 1.3, 0.75);
      this.ballTop = new THREE.Sprite(new THREE.SpriteMaterial({ map: triTex('#ffffff'), depthTest: false, sizeAttenuation: false, toneMapped: false }));
      this.ballTop.scale.set(0.016, 0.016, 1); this.ballTop.material.opacity = 0.85; this.ballTop.material.transparent = true; this.ballTop.renderOrder = 20; this.scene.add(this.ballTop);
      this.nextMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: triTex('#7fd4ff'), depthTest: false, sizeAttenuation: false, toneMapped: false, opacity: 0.9, transparent: true }));
      this.nextMark.scale.set(0.015, 0.015, 1); this.nextMark.renderOrder = 20; this.scene.add(this.nextMark);
      this.selMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: triTex('#ffe14a'), depthTest: false, sizeAttenuation: false, toneMapped: false, transparent: true, opacity: 0.95 }));
      this.selMark.scale.set(0.02, 0.02, 1); this.selMark.renderOrder = 21; this.scene.add(this.selMark);
      this.nextRing = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 40, 1, 0, Math.PI * 2), new THREE.MeshBasicMaterial({ color: '#58c8ff', transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, toneMapped: false }));
      this.nextRing.rotation.x = -Math.PI / 2; this.scene.add(this.nextRing);
      // controlled-player ring + set piece aim arrow
      this.ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.64, 40), new THREE.MeshBasicMaterial({ color: '#ffe14a', transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, toneMapped: false }));
      this.ring.rotation.x = -Math.PI / 2; this.scene.add(this.ring);
      const shp = new THREE.Shape();
      shp.moveTo(-0.18, 0); shp.lineTo(0.18, 0); shp.lineTo(0.18, 2.6); shp.lineTo(0.5, 2.6); shp.lineTo(0, 3.5); shp.lineTo(-0.5, 2.6); shp.lineTo(-0.18, 2.6); shp.closePath();
      this.arrow = new THREE.Mesh(new THREE.ShapeGeometry(shp), new THREE.MeshBasicMaterial({ color: '#ffe14a', transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      this.arrow.rotation.order = 'YXZ';
      this.scene.add(this.arrow);
    }
    for (const m of this.models) this.scene.remove(m.root);
    for (const s of this.contacts) this.scene.remove(s);
    for (const m of this.offModels) this.scene.remove(m.root);
    this.models = []; this.contacts = []; this.offModels = [];
    const contactMat = new THREE.MeshBasicMaterial({ map: this.contactTex, transparent: true, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -3 });
    const contactGeo = new THREE.PlaneGeometry(1.1, 1.1);
    const addContact = () => { const m = new THREE.Mesh(contactGeo, contactMat); m.rotation.x = -Math.PI / 2; m.position.y = 0.01; this.scene.add(m); this.contacts.push(m); };
    for (const p of g.all) {
      const m = buildModel({ kit: p.team.def.kit, num: p.num, name: p.name, gk: p.isGK });
      this.scene.add(m.root); this.models.push(m); addContact();
    }
    for (const o of g.officials) {
      const m = buildModel({ kit: null, num: 0, name: o.kind + Math.random(), ref: true });
      this.scene.add(m.root); this.offModels.push(m); addContact();
    }
    for (const c of this.coaches) this.scene.remove(c.m.root);
    this.coaches = [-1, 1].map((s, i) => {
      const m = buildModel({ coach: true, name: 'coach' + i });
      this.scene.add(m.root);
      return { m, e: { x: s * 11, z: -HW - 1.6, yaw: 0, anim: { type: 'idle', t: 0, phase: 0, spd: 0, lf: 0, ls: 0, look: 0, clock: i * 3, seed: i * 37 } } };
    });
    this.rec.frames = [];
    this.replay = null;
    this.cam.init = false;
  }

  // ---- live frame from game state ----
  updateLive(dt) {
    const g = this.g;
    const all = g.all;
    for (let i = 0; i < all.length; i++) this.poseEntity(this.models[i], all[i], dt, i);
    for (let i = 0; i < g.officials.length; i++) this.poseEntity(this.offModels[i], g.officials[i], dt, all.length + i);
    for (const c of this.coaches) {
      // pace the technical area a little and follow the ball with their eyes
      const e = c.e, a = e.anim; a.clock += dt;
      const tx = Math.sign(e.x) * 11 + Math.sin(a.clock * 0.25 + a.seed) * 2.5;
      const vx = (tx - e.x) * 0.6; e.x += vx * dt; a.spd = Math.abs(vx); a.lf = a.spd; a.phase += dt * Math.PI * a.spd / 0.7;
      a.type = a.spd > 0.25 ? 'run' : 'idle';
      const want = Math.atan2(g.ball.x - e.x, g.ball.z - e.z) * 0.6;
      e.yaw += (want - e.yaw) * Math.min(1, dt * 2);
      let lk = Math.atan2(g.ball.x - e.x, g.ball.z - e.z) - e.yaw; a.look = Math.max(-1, Math.min(1, lk));
      computePose(a, this.tmpPose); blendPose(c.m.cur, this.tmpPose, dt, 12);
      c.m.root.position.set(e.x, 0, e.z); c.m.root.rotation.y = e.yaw; applyPose(c.m, c.m.cur); groundFeet(c.m, a.type);
    }
    const b = g.ball;
    const prev = this.ball.position.clone();
    this.ball.position.set(b.x, b.y + (BALL_VIS - BALL_R) * (b.held ? 0 : 1), b.z);
    const dx = this.ball.position.x - prev.x, dz = this.ball.position.z - prev.z, d = Math.hypot(dx, dz);
    if (d > 1e-4 && d < 3) {
      const axis = new THREE.Vector3(dz, 0, -dx).normalize();
      this.ball.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, d / BALL_VIS));
      if (b.side) this.ball.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.side * dt));
    }
    this.record(g);
  }

  poseEntity(m, p, dt, idx) {
    p.anim.seed = m.seed * 100;
    computePose(p.anim, this.tmpPose);
    const ty = p.anim.type;
    const rate = (ty === 'dive' || ty === 'slide' || ty === 'fall') ? 16 : ty === 'kick' ? 30 : ty === 'run' ? 24 : 14;
    blendPose(m.cur, this.tmpPose, dt, rate);
    m.root.position.set(p.x, 0, p.z);
    m.root.rotation.y = p.yaw;
    applyPose(m, m.cur);
    groundFeet(m, ty);
    const c = this.contacts[idx];
    c.position.set(p.x, 0.01, p.z);
  }

  record(g) {
    const n = g.all.length + g.officials.length;
    const per = 3 + POSE_KEYS.length;
    const fr = new Float32Array(n * per + 7);
    let o = 0;
    const put = (p, m) => { fr[o++] = p.x; fr[o++] = p.z; fr[o++] = p.yaw; for (const k of POSE_KEYS) fr[o++] = k === 'pY' ? m.B.pelvis.position.y : m.cur[k]; };
    g.all.forEach((p, i) => put(p, this.models[i]));
    g.officials.forEach((p, i) => put(p, this.offModels[i]));
    const bp = this.ball.position, q = this.ball.quaternion;
    fr[o++] = bp.x; fr[o++] = bp.y; fr[o++] = bp.z; fr[o++] = q.x; fr[o++] = q.y; fr[o++] = q.z; fr[o++] = q.w;
    this.rec.frames.push({ t: g.time, fr });
    while (this.rec.frames.length > this.rec.max || (this.rec.frames.length && g.time - this.rec.frames[0].t > 10)) this.rec.frames.shift();
  }

  startReplay(fromT, toT) {
    const frames = this.rec.frames.filter((f) => f.t >= fromT && f.t <= toT);
    if (frames.length < 10) return false;
    this.replay = { frames, i: 0, t: frames[0].t, end: frames[frames.length - 1].t, speed: 0.8 };
    return true;
  }

  updateReplay(dt) {
    const r = this.replay;
    r.t += dt * r.speed;
    while (r.i < r.frames.length - 2 && r.frames[r.i + 1].t < r.t) r.i++;
    const a = r.frames[r.i], b = r.frames[Math.min(r.i + 1, r.frames.length - 1)];
    const k = b.t > a.t ? clamp((r.t - a.t) / (b.t - a.t), 0, 1) : 0;
    const A = a.fr, B = b.fr;
    const per = 3 + POSE_KEYS.length;
    const all = [...this.models, ...this.offModels];
    for (let i = 0; i < all.length; i++) {
      const m = all[i], o = i * per;
      const x = lerp(A[o], B[o], k), z = lerp(A[o + 1], B[o + 1], k);
      let ya = A[o + 2], dy = B[o + 2] - ya; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      m.root.position.set(x, 0, z); m.root.rotation.y = ya + dy * k;
      POSE_KEYS.forEach((key, j) => { m.cur[key] = lerp(A[o + 3 + j], B[o + 3 + j], k); });
      applyPose(m, m.cur);
      this.contacts[i].position.set(x, 0.01, z);
    }
    const o = all.length * per;
    this.ball.position.set(lerp(A[o], B[o], k), lerp(A[o + 1], B[o + 1], k), lerp(A[o + 2], B[o + 2], k));
    const qa = new THREE.Quaternion(A[o + 3], A[o + 4], A[o + 5], A[o + 6]), qb = new THREE.Quaternion(B[o + 3], B[o + 4], B[o + 5], B[o + 6]);
    this.ball.quaternion.copy(qa.slerp(qb, k));
    return r.t >= r.end;
  }

  // ---- camera ----
  updateCamera(dt, mode) {
    const bp = this.ball.position;
    const c = this.cam;
    const g = this.g;
    if (mode === 'replay') {
      const gs = sgn(bp.x || 1);
      const tz = clamp(bp.z, -20, 20);
      this.camera.position.set(gs * (HL + 9), 5.2, tz * 0.4 + 16);
      c.rx = damp(c.rx ?? bp.x, bp.x, 6, dt); c.rz = damp(c.rz ?? bp.z, bp.z, 6, dt); c.ry = damp(c.ry ?? bp.y, bp.y, 6, dt);
      this.camera.lookAt(c.rx, Math.max(0.8, c.ry * 0.6), c.rz);
      return;
    }
    c.rx = c.rz = c.ry = undefined;
    const b = g.ball;
    const lead = b.owner ? 0.35 : 0.22;
    const tx = clamp(bp.x + b.vx * lead, -HL + 4, HL - 4), tz = clamp(bp.z + b.vz * lead * 0.6, -HW + 2, HW - 2);
    if (!c.init || g.fade > 0.95) { c.fx = tx; c.fz = tz; c.init = true; }
    const P = { close: [12.8, 29, 0.5, 0.86, 3.4, 2.6], normal: [17, 39, 0.38, 0.78, 2.8, 2.0], wide: [20.5, 48.5, 0.3, 0.7, 2.4, 1.7] }[c.preset] || [12.8, 29, 0.5, 0.86, 3.4, 2.6];
    c.fx = damp(c.fx, tx, P[4], dt); c.fz = damp(c.fz, tz, P[5], dt);
    const near = clamp((Math.abs(c.fx) - 25) / 25, 0, 1);
    const z = c.zoom * (1 - near * 0.05);
    this.camera.position.set(c.fx * 0.86, P[0] * z, P[1] * z + c.fz * P[2]);
    this.camera.lookAt(c.fx, 0.4, c.fz * P[3] + 0.8);
    const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd);
    const fl = Math.hypot(fwd.x, fwd.z) || 1;
    g.camFwd = { x: fwd.x / fl, z: fwd.z / fl };
  }

  updateOverlays(dt) {
    const g = this.g;
    const ht = g.teams.find((t) => t.human);
    const cp = ht && ht.cp;
    const live = !this.replay;
    const active = live && (g.state === 'play' || g.state === 'restart' || g.state === 'kickoff');
    this.ring.visible = !!(cp && live && g.state !== 'goal');
    if (this.ring.visible) { this.ring.position.set(cp.x, 0.03, cp.z); this.ring.material.color.set(ht.charge ? '#ffffff' : '#ffe14a'); }
    this.selMark.visible = this.ring.visible;
    if (this.selMark.visible) this.selMark.position.set(cp.x, 2.3, cp.z);
    // aim arrow for set pieces: the tip points where the ball will go
    const r = g.restart;
    this.arrow.visible = !!(live && r && r.team.human && r.taker === cp && g.state === 'restart' && r.type !== 'kickoff');
    if (this.arrow.visible) {
      this.arrow.position.set(g.ball.x, 0.03, g.ball.z);
      this.arrow.rotation.set(Math.PI / 2, Math.atan2(r.aimX, r.aimZ), 0);
    }
    // ball pointers
    const bp = this.ball.position, by = bp.y - BALL_VIS;
    this.ballGround.visible = active && by > 0.35;
    if (this.ballGround.visible) { this.ballGround.position.set(bp.x, 0.015, bp.z); const s = 1 + by * 0.12; this.ballGround.scale.set(s, s, 1); }
    let land = null;
    if (active && by > 1.2 && g.ball.vy < 3 && !g.ball.held) {
      const pr = g.pred;
      for (let i = 1; i < pr.n; i++) { if (pr.s[i].y < 0.25) { land = pr.s[i]; break; } }
    }
    this.landing.visible = !!land;
    if (land) { this.landing.position.set(land.x, 0.016, land.z); const pulse = 1 + Math.sin(performance.now() * 0.012) * 0.08; this.landing.scale.set(pulse, pulse, 1); }
    this.ballTop.visible = active;
    this.ballTop.position.set(bp.x, bp.y + 0.75, bp.z);
    // next player LB would switch to
    let nx = null;
    if (ht && active && !(g.ball.owner && g.ball.owner.team === ht) && !(g.ball.held && g.ball.held.team === ht)) nx = nextSwitch(g, ht);
    this.nextMark.visible = !!nx; this.nextRing.visible = !!nx;
    if (nx) { this.nextMark.position.set(nx.x, 2.2, nx.z); this.nextRing.position.set(nx.x, 0.03, nx.z); }
    if (this.stadium) {
      this.crowdJump = Math.max(0, this.crowdJump - dt * 0.18);
      const st = this.stadium;
      st.crowdU.uTime.value += dt;
      st.crowdU.uJump.value = this.crowdJump;
      for (const t of st.boardTexs) t.offset.x = (t.offset.x + dt * 0.018) % 1;
    }
  }

  // phone tap -> point on the pitch (handles the CSS-rotated landscape view)
  screenToGround(cx, cy) {
    const app = this.canvas.parentElement;
    const rot = app && app.classList.contains('rot');
    const u = rot ? cy : cx, v = rot ? window.innerWidth - cx : cy;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(u / w * 2 - 1, -(v / h * 2 - 1)), this.camera);
    const t = -ray.ray.origin.y / ray.ray.direction.y;
    if (!(t > 0)) return null;
    const p = ray.ray.origin.clone().addScaledVector(ray.ray.direction, t);
    return { x: clamp(p.x, -HL + 0.5, HL - 0.5), z: clamp(p.z, -HW + 0.5, HW - 0.5) };
  }

  render() { if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera); }
  dropPost() { this.composer = null; }

  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, vis: v.z < 1 && v.z > -1, nx: v.x, ny: v.y };
  }
}
