import { HL, GOAL_HW, GOAL_H, GOAL_D, BALL_R, G, DRAG_K, ROLL_C, MAGNUS, POST_R } from './constants.js';
import { clamp, sgn } from './util.js';

export class Ball {
  constructor() { this.reset(0, 0); }
  reset(x, z) {
    this.x = x; this.y = BALL_R; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.side = 0; this.top = 0;          // sidespin (about vertical) and topspin, rad/s
    this.owner = null; this.held = null; this.lastTouch = null; this.intended = null;
    this.px = x; this.py = this.y; this.pz = z;
    this.inGoal = 0;
  }
  setVel(vx, vy, vz, side = 0, top = 0) { this.vx = vx; this.vy = vy; this.vz = vz; this.side = side; this.top = top; }
  get hs() { return Math.hypot(this.vx, this.vz); }
  get speed() { return Math.hypot(this.vx, this.vy, this.vz); }
  copyPhys(o) {
    this.x = o.x; this.y = o.y; this.z = o.z; this.vx = o.vx; this.vy = o.vy; this.vz = o.vz;
    this.side = o.side; this.top = o.top; this.inGoal = o.inGoal; this.px = o.px; this.py = o.py; this.pz = o.pz;
    this.held = null; this.owner = null;
  }
}

export function stepBall(b, dt, ev) {
  if (b.held) return;
  const n = Math.max(1, Math.ceil(dt * 240));
  const h = dt / n;
  for (let i = 0; i < n; i++) sub(b, h, ev);
}

function sub(b, h, ev) {
  b.px = b.x; b.py = b.y; b.pz = b.z;
  const grounded = b.y <= BALL_R + 0.003 && Math.abs(b.vy) < 0.3;
  if (grounded) {
    b.y = BALL_R; b.vy = 0;
    const s = Math.hypot(b.vx, b.vz);
    if (s > 1e-4) {
      const ns = Math.max(0, s - (ROLL_C + DRAG_K * s * s) * h);
      b.vx *= ns / s; b.vz *= ns / s;
    } else { b.vx = 0; b.vz = 0; }
    // a little residual swerve from sidespin on the ground
    if (b.side !== 0 && s > 1) { b.vx += MAGNUS * 0.25 * b.side * b.vz * h; b.vz -= MAGNUS * 0.25 * b.side * b.vx * h; }
    const k = Math.exp(-5 * h); b.side *= k; b.top *= k;
  } else {
    const s = Math.hypot(b.vx, b.vy, b.vz);
    let ax = -DRAG_K * s * b.vx, ay = -DRAG_K * s * b.vy - G, az = -DRAG_K * s * b.vz;
    if (b.side !== 0) { ax += MAGNUS * b.side * b.vz; az -= MAGNUS * b.side * b.vx; }
    if (b.top !== 0) {
      const vh = Math.hypot(b.vx, b.vz);
      if (vh > 0.5) { ax += MAGNUS * b.top * b.vx * b.vy / vh; ay -= MAGNUS * b.top * vh; az += MAGNUS * b.top * b.vz * b.vy / vh; }
    }
    b.vx += ax * h; b.vy += ay * h; b.vz += az * h;
    const k = Math.exp(-0.25 * h); b.side *= k; b.top *= k;
  }
  b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
  if (b.y < BALL_R) {
    b.y = BALL_R;
    if (b.vy < -1.0) {
      const e = Math.max(0.42, 0.64 - (-b.vy) * 0.012);
      b.vy = -b.vy * e;
      const f = 0.84 + Math.min(0.08, b.top * 0.004);
      b.vx *= f; b.vz *= f; b.top *= 0.4;
      if (ev && b.vy > 1.6) ev.push({ type: 'bounce', v: b.vy });
    } else b.vy = 0;
  }
  goals(b, ev);
}

function goals(b, ev) {
  for (let gs = -1; gs <= 1; gs += 2) {
    const lx = b.x * gs;
    if (lx < HL - 3) continue;
    const gx = gs * HL;
    const cy = clamp(b.y, 0, GOAL_H);
    post(b, gx, cy, -GOAL_HW, ev);
    post(b, gx, cy, GOAL_HW, ev);
    post(b, gx, GOAL_H, clamp(b.z, -GOAL_HW, GOAL_HW), ev);
    const plx = b.px * gs;
    const nlx = b.x * gs;
    if (plx <= HL && nlx > HL && Math.abs(b.z) < GOAL_HW && b.y < GOAL_H) b.inGoal = gs;
    if (nlx < HL - 0.4 && b.inGoal === gs) b.inGoal = 0;
    if (b.inGoal === gs) {
      if (nlx > HL + GOAL_D - BALL_R) {
        b.x = gs * (HL + GOAL_D - BALL_R);
        if (b.vx * gs > 0) { if (ev && b.vx * gs > 3) ev.push({ type: 'net', v: b.vx * gs }); b.vx *= -0.12; b.vz *= 0.5; b.vy *= 0.5; }
      }
      if (Math.abs(b.z) > GOAL_HW - BALL_R) {
        const s = sgn(b.z); b.z = s * (GOAL_HW - BALL_R);
        if (b.vz * s > 0) { b.vz *= -0.12; b.vx *= 0.6; }
      }
      if (b.y > GOAL_H - BALL_R) { b.y = GOAL_H - BALL_R; if (b.vy > 0) b.vy *= -0.1; b.vx *= 0.7; b.vz *= 0.7; }
      b.vx *= 0.995; b.vz *= 0.995;
    } else if (nlx > HL && nlx < HL + GOAL_D + 0.2) {
      if (Math.abs(b.pz) >= GOAL_HW && Math.abs(b.z) < GOAL_HW + BALL_R && b.y < GOAL_H) {
        b.z = sgn(b.pz) * (GOAL_HW + BALL_R); b.vz *= -0.1; b.vx *= 0.5;
      }
      if (b.py >= GOAL_H && b.y < GOAL_H + BALL_R && Math.abs(b.z) < GOAL_HW) {
        b.y = GOAL_H + BALL_R; b.vy = Math.abs(b.vy) * 0.15; b.vx *= 0.6; b.vz *= 0.6;
      }
    }
  }
}

function post(b, cx, cy, cz, ev) {
  const dx = b.x - cx, dy = b.y - cy, dz = b.z - cz;
  const d = Math.hypot(dx, dy, dz), m = BALL_R + POST_R;
  if (d < m && d > 1e-6) {
    const nx = dx / d, ny = dy / d, nz = dz / d;
    b.x = cx + nx * m; b.y = cy + ny * m; b.z = cz + nz * m;
    const vn = b.vx * nx + b.vy * ny + b.vz * nz;
    if (vn < 0) {
      b.vx -= 1.62 * vn * nx; b.vy -= 1.62 * vn * ny; b.vz -= 1.62 * vn * nz;
      if (ev && -vn > 2) ev.push({ type: 'post', v: -vn });
    }
  }
}

// Predicted ball path (ignores players). Filled into a preallocated buffer.
const tmp = new Ball();
export function makePred(n = 80) {
  const s = [];
  for (let i = 0; i < n; i++) s.push({ t: 0, x: 0, y: 0, z: 0 });
  return { s, n: 0 };
}
export function predictBall(b, pr, dt = 1 / 20, T = 3.6) {
  if (b.owner || b.held) {
    const s = pr.s[0]; s.t = 0; s.x = b.x; s.y = b.y; s.z = b.z; pr.n = 1; return;
  }
  tmp.copyPhys(b);
  let n = 0;
  const s0 = pr.s[n++]; s0.t = 0; s0.x = b.x; s0.y = b.y; s0.z = b.z;
  for (let t = dt; t <= T + 1e-6 && n < pr.s.length; t += dt) {
    stepBall(tmp, dt, null);
    const s = pr.s[n++]; s.t = t; s.x = tmp.x; s.y = tmp.y; s.z = tmp.z;
  }
  pr.n = n;
}
