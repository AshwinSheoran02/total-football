import { HL, HW } from './constants.js';
import { clamp, rand, wrapAng, turnToward } from './util.js';

const N = (v) => clamp((v - 45) / 50, 0, 1);

export class Player {
  constructor(team, def, slot, idx) {
    this.team = team; this.idx = idx; this.num = def.num; this.name = def.name; this.role = def.role; this.slot = slot;
    this.raw = def.r;
    this.r = { pac: N(def.r.pac), sho: N(def.r.sho), pas: N(def.r.pas), dri: N(def.r.dri), def: N(def.r.def), phy: N(def.r.phy), gk: N(def.r.gk) };
    this.isGK = def.role === 'GK';
    this.maxJog = 3.1 + this.r.pac * 0.6;
    this.maxSprint = 6.4 + this.r.pac * 2.1;
    this.acc = 4.8 + this.r.pac * 2.1;
    this.x = 0; this.z = 0; this.vx = 0; this.vz = 0; this.yaw = 0;
    // intent (set by AI or human each frame)
    this.mx = 0; this.mz = 0; this.sprintOn = false; this.faceOn = false; this.faceX = 0; this.faceZ = 1;
    this.jockey = false; this.shield = false; this.speedCap = 99;
    // state
    this.state = 'move'; this.stT = 0; this.stDur = 0;
    this.kick = null; this.kickCD = 0; this.touchT = 0; this.touchInt = 0.25; this.ltdx = 0; this.ltdz = 1;
    this.tk = null; this.dive = null; this.saveCD = 0; this.holdDur = 1.5; this.saving = false;
    this.stamina = 1; this.queued = null; this.fixed = null;
    this.anim = { type: 'idle', t: 0, phase: Math.random() * 6.28, spd: 0, side: 1, h: 1, kind: 'pass', touch: 0, ready: false, lf: 0, ls: 0, sprint: false, yawRate: 0, look: 0, relaxed: false, seed: Math.random() * 100, clock: 0, pyaw: 0 };
    this.ai = { decT: 0, hold: 0, dx: 1, dz: 0, mag: 0, sprint: false, run: null, runTo: null, runCheck: rand(0.5, 1.5), tackleT: rand(0.2, 0.6), react: null, it: { t: 9, x: 0, z: 0 }, penDive: null };
  }
  get fx() { return Math.sin(this.yaw); }
  get fz() { return Math.cos(this.yaw); }
  speed() { return Math.hypot(this.vx, this.vz); }
  reach() { return this.isGK ? 0.95 : 0.74 + this.r.dri * 0.2; }
  tx() { return this.x * this.team.side; }
  setState(s, dur) { this.state = s; this.stT = 0; this.stDur = dur; }
  free() { return this.state === 'move'; }
  resetTransient() {
    this.setState('move', 0); this.kick = null; this.tk = null; this.dive = null; this.queued = null; this.fixed = null;
    this.ai.run = null; this.ai.runTo = null; this.ai.react = null; this.ai.penDive = null; this.saving = false;
    this.mx = 0; this.mz = 0; this.sprintOn = false; this.jockey = false; this.shield = false; this.faceOn = false;
  }
}

// Integrates intent into velocity/position with acceleration limits and momentum.
export function integrate(g, p, dt) {
  const st = p.state;
  let m = Math.hypot(p.mx, p.mz), dx = 0, dz = 0;
  if (m > 1e-3) { dx = p.mx / m; dz = p.mz / m; m = Math.min(1, m); }
  if (st === 'move' || st === 'kick' || st === 'stumble' || st === 'celebrate' || st === 'header') {
    const fat = 0.8 + 0.2 * p.stamina;
    let top = (p.sprintOn ? p.maxSprint : p.maxJog) * fat;
    if (g.ball.owner === p) top *= p.sprintOn ? 0.93 : 0.9;
    if (st === 'kick') top *= 0.5;
    if (st === 'stumble') top = Math.min(top, 2.2);
    if (p.jockey) top = Math.min(top, 3.4);
    if (p.shield) top = Math.min(top, 3.0);
    top = Math.min(top, p.speedCap);
    const tvx = dx * m * top, tvz = dz * m * top;
    let ex = tvx - p.vx, ez = tvz - p.vz;
    const e = Math.hypot(ex, ez);
    const cur = Math.hypot(p.vx, p.vz), tgt = m * top;
    const dot = p.vx * tvx + p.vz * tvz;
    // accelerating gets harder near top speed; braking/turning hard is quicker but momentum still matters
    let a;
    if (tgt > cur && dot >= 0) a = p.acc * (1 - 0.5 * cur / (p.maxSprint + 0.1)) + 1.5;
    else a = 9 + p.r.phy * 2.5;
    if (p.jockey) a = 14;
    const mx = a * dt;
    if (e > mx) { ex *= mx / e; ez *= mx / e; }
    p.vx += ex; p.vz += ez;
  } else if (st === 'slide') {
    const s = Math.hypot(p.vx, p.vz);
    if (s > 0) { const ns = Math.max(0, s - 6.5 * dt); p.vx *= ns / s; p.vz *= ns / s; }
  } else if (st === 'tackle') {
    const s = Math.hypot(p.vx, p.vz);
    const k = p.tk;
    if (k && p.stT < 0.22) { const want = Math.max(s, 3.2); p.vx = k.dx * want; p.vz = k.dz * want; }
    else if (s > 0) { const ns = Math.max(0, s - 10 * dt); p.vx *= ns / s; p.vz *= ns / s; }
  } else if (st === 'dive') {
    // handled by dive logic
  } else {
    const s = Math.hypot(p.vx, p.vz);
    if (s > 0) { const ns = Math.max(0, s - 12 * dt); p.vx *= ns / s; p.vz *= ns / s; }
  }
  p.x += p.vx * dt; p.z += p.vz * dt;

  // facing
  if (st === 'move' || st === 'celebrate' || st === 'stumble' || st === 'header') {
    let want = null;
    if (p.faceOn) want = Math.atan2(p.faceX, p.faceZ);
    else {
      const s = Math.hypot(p.vx, p.vz);
      if (s > 0.35) want = Math.atan2(p.vx, p.vz);
      else if (m > 0.1) want = Math.atan2(dx, dz);
    }
    if (want !== null) {
      const s = Math.hypot(p.vx, p.vz);
      const rate = p.jockey ? 13 : clamp(15 - s * 1.1, 5.5, 15);
      p.yaw = turnToward(p.yaw, want, rate * dt);
    }
  }
  // stamina
  const sp = Math.hypot(p.vx, p.vz);
  if (p.sprintOn && sp > p.maxJog * 1.05) p.stamina = Math.max(0, p.stamina - dt * 0.024);
  else p.stamina = Math.min(1, p.stamina + dt * (sp < 2.5 ? 0.02 : 0.009));
  p.x = clamp(p.x, -HL - 6, HL + 6);
  p.z = clamp(p.z, -HW - 4.5, HW + 4.5);
}

// Gait / animation bookkeeping (logic side; the view turns this into a pose)
export function updateAnimParams(g, p, dt) {
  const a = p.anim;
  const sp = Math.hypot(p.vx, p.vz);
  a.spd = sp;
  a.clock += dt;
  // velocity in the player's own frame (forward / left) so legs can strafe and backpedal instead of sliding
  const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
  a.lf = p.vx * sy + p.vz * cy;
  a.ls = p.vx * cy - p.vz * sy;
  let dy = p.yaw - a.pyaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
  a.yawRate = a.yawRate + ((dt > 0 ? dy / dt : 0) - a.yawRate) * Math.min(1, dt * 12);
  a.pyaw = p.yaw;
  a.sprint = !!p.sprintOn && sp > p.maxJog * 0.92;
  // stride length matched to how far the legs actually swing, so feet plant instead of skating
  const amp = Math.min(1, 0.25 + sp * 0.085);
  const fwd = sp > 0.05 ? Math.abs(a.lf) / sp : 1;
  const stepLen = Math.max(0.32, 2.0 * Math.sin(amp) * 1.12 * (0.72 + 0.28 * fwd));
  a.phase += dt * Math.PI * sp / stepLen;
  if (sp < 0.5 && Math.abs(a.yawRate) > 1.2) a.phase += dt * Math.abs(a.yawRate) * 1.1; // stepping round on the spot
  if (a.phase > 1e4) a.phase -= 1e4;
  a.touch = Math.max(0, a.touch - dt * 5);
  const b = g.ball;
  const bd = Math.hypot(b.x - p.x, b.z - p.z);
  let look = Math.atan2(b.x - p.x, b.z - p.z) - p.yaw;
  while (look > Math.PI) look -= 2 * Math.PI; while (look < -Math.PI) look += 2 * Math.PI;
  a.look = Math.max(-1.1, Math.min(1.1, look));
  a.relaxed = bd > 32 && g.state !== 'play' ? true : bd > 38;
  switch (p.state) {
    case 'kick': a.type = 'kick'; a.t = p.stDur > 0 ? p.stT / p.stDur : 1; break;
    case 'tackle': a.type = 'tackle'; a.t = p.stT / p.stDur; break;
    case 'slide': a.type = 'slide'; a.t = p.stT / p.stDur; break;
    case 'fall': a.type = 'fall'; a.t = p.stT / p.stDur; break;
    case 'stumble': a.type = 'stumble'; a.t = p.stT / p.stDur; break;
    case 'dive': a.type = 'dive'; a.t = p.stT / p.stDur; break;
    case 'gkhold': a.type = sp > 0.4 ? 'holdwalk' : 'hold'; a.t = Math.min(1, p.stT / 0.3); break;
    case 'header': a.type = 'header'; a.t = p.stT / p.stDur; break;
    case 'celebrate': a.type = 'celebrate'; a.t = p.stT; break;
    default:
      if (g.ball.held === p && !p.isGK) { a.type = 'throw'; a.t = 0; }
      else if (p.jockey) a.type = 'jockey';
      else if (p.isGK && a.ready && sp < 2.5) a.type = 'gkready';
      else a.type = sp > 0.25 || Math.abs(a.yawRate) > 1.2 ? 'run' : 'idle';
  }
}

export function faceToward(p, x, z) {
  p.faceOn = true; p.faceX = x - p.x; p.faceZ = z - p.z;
  if (Math.abs(p.faceX) + Math.abs(p.faceZ) < 1e-4) p.faceOn = false;
}

export function yawTo(x, z) { return Math.atan2(x, z); }
export { wrapAng };
