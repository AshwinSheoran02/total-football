import { HL, HW, GOAL_HW, GOAL_H, BOX_D, BOX_HW, BALL_R, G, DRAG_K, ROLL_C, LOFT_TYPES } from './constants.js';
import { Ball, stepBall } from './ball.js';
import { clamp, rand, gauss, sgn, rot2, segDist, lerp } from './util.js';

const sim = new Ball();

// Initial speed for a rolling pass to cover d metres and still be moving at vf.
// From dv/dx = -(c + k v^2)/v  =>  d = ln((c + k v0^2)/(c + k vf^2)) / (2k)
export function groundSpeedFor(d, vf) {
  const k = DRAG_K, c = ROLL_C;
  const v2 = ((c + k * vf * vf) * Math.exp(2 * k * d) - c) / k;
  return Math.sqrt(Math.max(0.01, v2));
}
export function groundTime(v0, d) {
  let v = v0, s = 0, t = 0; const h = 1 / 60;
  while (s < d && t < 6 && v > 0.05) { v -= (ROLL_C + DRAG_K * v * v) * h; s += v * h; t += h; }
  return t;
}

function lobRange(x0, y0, z0, vx, vy, vz, side) {
  const b = sim; b.reset(x0, z0); b.y = y0; b.setVel(vx, vy, vz, side, 0);
  const h = 1 / 90;
  for (let i = 0; i < 900; i++) { stepBall(b, h, null); if (b.vy <= 0 && b.y <= BALL_R + 0.02) break; }
  return { L: Math.hypot(b.x - x0, b.z - z0), x: b.x, z: b.z };
}

// Velocity that lands a lofted ball at (x1,z1) with the given apex height. Iterates against the real drag model.
export function solveLob(x0, y0, z0, x1, z1, apex, side = 0) {
  const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz) || 0.01;
  let ux = dx / d, uz = dz / d;
  const vy = Math.sqrt(2 * G * Math.max(0.3, apex - y0));
  const tf = (vy + Math.sqrt(vy * vy + 2 * G * Math.max(0, y0 - BALL_R))) / G;
  let vh = d / tf;
  let ang = 0;
  for (let it = 0; it < 5; it++) {
    const [ax, az] = rot2(ux, uz, ang);
    const r = lobRange(x0, y0, z0, ax * vh, vy, az * vh, side);
    if (r.L < 0.1) break;
    vh *= clamp(d / r.L, 0.6, 1.6);
    if (side !== 0) {
      // lateral miss correction for curling crosses
      const lat = (r.x - x1) * (-uz) + (r.z - z1) * ux;
      ang -= lat / d * 0.9;
    }
  }
  const [ax, az] = rot2(ux, uz, ang);
  return { vx: ax * vh, vy, vz: az * vh };
}

// Velocity for a driven ball (shot/header) of horizontal speed `speed` that passes through (tx,ty,tz).
export function solveShot(x0, y0, z0, tx, ty, tz, speed, side, top) {
  const dx = tx - x0, dz = tz - z0, d = Math.hypot(dx, dz) || 0.01;
  const ux = dx / d, uz = dz / d;
  const t0 = d / speed * 1.12;
  let vy = (ty - y0) / t0 + 0.5 * G * t0;
  let yawOff = 0;
  for (let it = 0; it < 4; it++) {
    const [dirx, dirz] = rot2(ux, uz, yawOff);
    const b = sim; b.reset(x0, z0); b.y = y0; b.setVel(dirx * speed, vy, dirz * speed, side, top);
    let hit = null, t = 0;
    const h = 1 / 120;
    for (let i = 0; i < 700; i++) {
      stepBall(b, h, null); t += h;
      const along = (b.x - x0) * ux + (b.z - z0) * uz;
      if (along >= d) { hit = { lat: (b.x - tx) * (-uz) + (b.z - tz) * ux, y: b.y, t }; break; }
      if ((b.vx * ux + b.vz * uz) < 0.5) break;
    }
    if (!hit) { vy += 1.5; continue; }
    yawOff -= hit.lat / d;
    vy += (ty - hit.y) / Math.max(0.15, hit.t);
  }
  const [dirx, dirz] = rot2(ux, uz, yawOff);
  return { vx: dirx * speed, vy, vz: dirz * speed };
}

export function nearestOppDist(g, p) {
  let m = 99;
  for (const o of p.team.opp.players) { const d = Math.hypot(o.x - p.x, o.z - p.z); if (d < m) m = d; }
  return m;
}
export function oppDistTo(team, x, z, skipGK = false) {
  let m = 99;
  for (const o of team.opp.players) { if (skipGK && o.isGK) continue; const d = Math.hypot(o.x - x, o.z - z); if (d < m) m = d; }
  return m;
}

// Assisted target selection in a cone around the aim direction.
export function choosePassTarget(g, p, dx, dz, kind) {
  const side = p.team.side;
  let best = null, bs = -1e9;
  for (const t of p.team.players) {
    if (t === p) continue;
    if (t.isGK && kind !== 'ground') continue;
    if (t.state === 'fall') continue;
    const rx = t.x - p.x, rz = t.z - p.z, d = Math.hypot(rx, rz);
    if (d < 2.5) continue;
    const cos = (rx * dx + rz * dz) / d;
    const coneMin = kind === 'through' ? 0.45 : kind === 'lob' ? 0.55 : 0.5;
    if (cos < coneMin) continue;
    let s = cos * 3.2 - d * (kind === 'lob' ? 0.01 : kind === 'through' ? 0.02 : 0.03);
    if (kind === 'through') s += (t.x - p.x) * side * 0.03 + (t.slot.line >= 2 ? 0.35 : 0);
    if (g.offsidePos(t)) s -= 1.0;
    s += Math.min(6, oppDistTo(p.team, t.x, t.z)) * 0.05;
    if (t.isGK) s -= 0.8;
    if (s > bs) { bs = s; best = t; }
  }
  return best;
}

export function chooseCrossTarget(g, p, dx, dz, stick) {
  const side = p.team.side;
  let best = null, bs = -1e9;
  for (const t of p.team.players) {
    if (t === p || t.isGK) continue;
    const tX = t.x * side;
    if (tX < HL - 20 || Math.abs(t.z) > BOX_HW) continue;
    let s = Math.min(5, oppDistTo(p.team, t.x, t.z)) * 0.3 + t.r.phy * 0.5 + (tX > HL - 12 ? 0.5 : 0);
    if (stick) { const rx = t.x - p.x, rz = t.z - p.z, d = Math.hypot(rx, rz) || 1; s += ((rx * dx + rz * dz) / d) * 2.5; }
    if (s > bs) { bs = s; best = t; }
  }
  return best;
}

export function inCrossZone(p) {
  const side = p.team.side;
  return p.x * side > HL - 30 && Math.abs(p.z) > BOX_HW - 5;
}

// --- Kicks -------------------------------------------------------------------------------------------
export function startKick(g, p, k) {
  const shot = k.type === 'shot' || k.type === 'finesse' || k.type === 'chip';
  const lofted = LOFT_TYPES.has(k.type);
  p.kick = k; k.done = false;
  const dur = k.type === 'throwin' ? 0.55 : shot ? 0.46 : lofted ? 0.42 : 0.34;
  p.setState('kick', dur);
  k.contact = k.type === 'throwin' ? 0.22 : shot ? 0.15 : lofted ? 0.14 : 0.1;
  if (k.instant) k.contact = 0.01;
  if ((shot || k.type === 'volley') && !k.aimDirSet) {
    // shots are struck toward the goal; the stick only picks the corner
    const gx = p.team.side * HL;
    k.dx = gx - p.x; k.dz = -p.z * 0.85; k.aimDirSet = true;
  }
  const dl = Math.hypot(k.dx || 0, k.dz || 0);
  if (dl < 1e-3) { k.dx = p.fx; k.dz = p.fz; } else { k.dx /= dl; k.dz /= dl; }
  p.anim.kind = k.type === 'throwin' ? 'throw' : (k.type === 'gkthrow' && g.ball.held === p) ? 'gkthrow' : shot ? 'shot' : lofted ? 'lob' : 'pass';
  if (k.receiver === undefined) k.receiver = null;
}

function bodyAngleMul(p, dx, dz) {
  const c = clamp(p.fx * dx + p.fz * dz, -1, 1);
  return 1 + (Math.acos(c) / Math.PI) * 1.5;
}

export function executeKick(g, p, k) {
  const b = g.ball;
  const fromHands = b.held === p;
  if (b.held && !fromHands) return false;
  if (b.owner && b.owner !== p) return false;
  if (!fromHands) {
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    const lim = k.firstTime ? 1.35 : 1.5;
    if (d > lim || b.y > 2.4) return false;
  }
  const team = p.team, side = team.side;
  const D = team.human ? { err: 1 } : g.diffFor(team);
  let x0 = b.x, y0 = b.y, z0 = b.z;
  if (fromHands) {
    y0 = k.type === 'throwin' ? 2.05 : k.type === 'gkthrow' ? 1.5 : 0.55;
    x0 = p.x + p.fx * 0.45; z0 = p.z + p.fz * 0.45;
    if (k.type === 'throwin') { x0 = p.x; z0 = p.z - sgn(p.z) * 0.6; }
    x0 = clamp(x0, -HL + 0.25, HL - 0.25); z0 = clamp(z0, -HW + 0.25, HW - 0.25);
    b.x = x0; b.y = y0; b.z = z0;
  }
  const power = clamp(k.power ?? 0.5, 0, 1);
  const press = nearestOppDist(g, p);
  const pMul = 1 + Math.max(0, 2.6 - press) * 0.32;
  let dx = k.dx, dz = k.dz;
  const bMul = fromHands ? 1 : bodyAngleMul(p, dx, dz);
  const air = !fromHands && b.y > 0.45;
  const volleyMul = air ? 1.5 : 1;
  let receiver = k.receiver || null;
  let vel = null, spin = 0, top = 0, tgtX = null, tgtZ = null;
  const errMul = (D.err || 1) * (k.errMul || 1);

  const groundTo = (tx, tz, vf, sigma, lift = 0) => {
    const ddx = tx - x0, ddz = tz - z0, d = Math.hypot(ddx, ddz) || 0.1;
    let v0 = Math.min(32, groundSpeedFor(d, vf));
    let ux = ddx / d, uz = ddz / d;
    [ux, uz] = rot2(ux, uz, gauss() * sigma);
    v0 *= 1 + gauss() * 0.035 * (1.3 - p.r.pas) * errMul;
    return { vx: ux * v0, vy: lift, vz: uz * v0 };
  };
  const passSigma = (0.012 + (1 - p.r.pas) * 0.045) * pMul * bMul * volleyMul * errMul;

  switch (k.type) {
    case 'pass': case 'driven': case 'gkthrow': case 'headpass': {
      if (!receiver && !k.target) receiver = choosePassTarget(g, p, dx, dz, 'ground');
      const vf = k.type === 'driven' ? 16 + power * 6 : k.type === 'gkthrow' ? 9.5 + power * 5 : 11 + power * 8;
      if (receiver) {
        const r = receiver;
        let d0 = Math.hypot(r.x - x0, r.z - z0);
        let tt = groundTime(groundSpeedFor(d0, vf), d0);
        tgtX = r.x + r.vx * tt * 0.7; tgtZ = r.z + r.vz * tt * 0.7;
        
      } else if (k.target) { tgtX = k.target.x; tgtZ = k.target.z; }
      else { const L = 5 + power * 28; tgtX = x0 + dx * L; tgtZ = z0 + dz * L; }
      const sig = passSigma * (k.type === 'driven' ? 1.25 : 1) * (k.type === 'gkthrow' ? 0.6 : 1);
      vel = groundTo(tgtX, tgtZ, vf, sig, k.type === 'driven' ? 1.0 : k.type === 'gkthrow' ? 1.2 : 0);
      if (k.type === 'headpass') { vel.vx *= 0.85; vel.vz *= 0.85; vel.vy = 1.2; }
      break;
    }
    case 'through': {
      if (!receiver && !k.target) receiver = choosePassTarget(g, p, dx, dz, 'through');
      if (k.target) { tgtX = k.target.x; tgtZ = k.target.z; }
      else if (receiver) {
        const r = receiver;
        let rx = side * 0.65 + dx * 0.35, rz = dz * 0.35;
        const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
        const lead = 5 + power * 12;
        tgtX = r.x + rx * lead + r.vx * 0.35; tgtZ = r.z + rz * lead + r.vz * 0.35;
      } else { const L = 8 + power * 24; tgtX = x0 + dx * L; tgtZ = z0 + dz * L; }
      tgtX = clamp(tgtX, -HL + 1.5, HL - 1.5); tgtZ = clamp(tgtZ, -HW + 1.5, HW - 1.5);
      if (receiver) receiver.ai.runTo = { x: tgtX, z: tgtZ, t: g.time + 3.2 };
      vel = groundTo(tgtX, tgtZ, 8 + power * 4, passSigma * 1.1);
      break;
    }
    case 'lob': case 'lobthrough': case 'throwin': case 'clear': case 'gkkick': {
      if (!receiver && !k.target && k.type !== 'clear') receiver = choosePassTarget(g, p, dx, dz, k.type === 'lobthrough' ? 'through' : 'lob');
      let apex;
      if (k.target) { tgtX = k.target.x; tgtZ = k.target.z; }
      else if (receiver) {
        const r = receiver;
        const d0 = Math.hypot(r.x - x0, r.z - z0);
        if (k.type === 'lobthrough') {
          let rx = side * 0.7 + dx * 0.3, rz = dz * 0.3; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
          const lead = 5 + power * 10;
          tgtX = r.x + rx * lead; tgtZ = r.z + rz * lead;
        } else {
          const T = 0.7 + d0 / 24;
          tgtX = r.x + r.vx * T * 0.8; tgtZ = r.z + r.vz * T * 0.8;
        }
      } else {
        const L = k.type === 'clear' ? 30 + power * 20 : k.type === 'gkkick' ? 45 + power * 15 : 10 + power * 38;
        tgtX = x0 + dx * L; tgtZ = z0 + dz * L;
      }
      tgtX = clamp(tgtX, -HL + 1, HL - 1); tgtZ = clamp(tgtZ, -HW + 1, HW - 1);
      if (receiver && (k.type === 'lobthrough')) receiver.ai.runTo = { x: tgtX, z: tgtZ, t: g.time + 3.5 };
      const d = Math.hypot(tgtX - x0, tgtZ - z0);
      if (k.type === 'throwin') apex = 2.25 + Math.min(0.9, d * 0.03) + power * 0.35;
      else if (k.type === 'clear') apex = 9 + power * 6;
      else if (k.type === 'gkkick') apex = 10.5 + power * 4;
      else if (k.type === 'lobthrough') apex = 2.7 + d * 0.045 + power * 1.0;
      else apex = clamp(2.2 + d * 0.07 + power * 1.3, 2.4, 12);
      vel = solveLob(x0, y0, z0, tgtX, tgtZ, apex, 0);
      const sig = (k.type === 'throwin' ? 0.02 : 0.018 + (1 - p.r.pas) * 0.05) * pMul * bMul * volleyMul * errMul * (k.type === 'clear' ? 2 : 1);
      [vel.vx, vel.vz] = rot2(vel.vx, vel.vz, gauss() * sig);
      const sm = 1 + gauss() * (0.03 + (1 - p.r.pas) * 0.04) * errMul;
      vel.vx *= sm; vel.vz *= sm; vel.vy *= 1 + gauss() * 0.03;
      break;
    }
    case 'cross': {
      if (!receiver && !k.target) receiver = chooseCrossTarget(g, p, dx, dz, !!k.stick);
      if (k.target) { tgtX = k.target.x; tgtZ = k.target.z; }
      else if (receiver) {
        tgtX = receiver.x + receiver.vx * 0.9; tgtZ = receiver.z + receiver.vz * 0.9;
      } else { tgtX = side * (HL - 9); tgtZ = clamp(p.z * -0.1, -6, 6); }
      tgtX = clamp(tgtX * side, HL - 18, HL - 3) * side; tgtZ = clamp(tgtZ, -BOX_HW + 3, BOX_HW - 3);
      // inswinging curl: lateral accel pointing toward the goal line
      const ddx = tgtX - x0, ddz = tgtZ - z0, dd = Math.hypot(ddx, ddz) || 1;
      const latX = ddz / dd, latZ = -ddx / dd;          // direction of accel for positive spin
      spin = (latX * side > 0 ? 1 : -1) * rand(8, 14);
      const apex = 2.7 + power * 1.6 + dd * 0.022;
      vel = solveLob(x0, y0, z0, tgtX, tgtZ, apex, spin);
      const sig = (0.02 + (1 - p.r.pas) * 0.05) * pMul * bMul * errMul;
      [vel.vx, vel.vz] = rot2(vel.vx, vel.vz, gauss() * sig);
      break;
    }
    case 'shot': case 'finesse': case 'chip': case 'volley': {
      const gx = side * HL;
      const gdx = gx - x0, gdz = -z0, gd = Math.hypot(gdx, gdz) || 1;
      const ux = gdx / gd, uz = gdz / gd, perpx = -uz, perpz = ux;
      let aimZ, aimY;
      if (k.aimZ !== undefined) { aimZ = k.aimZ; aimY = k.aimY ?? 0.8; }
      else {
        const lat = k.stick ? (k.sx * perpx + k.sz * perpz) : 0;
        // map stick across the goal mouth (goal z axis); perp's z-component orients it
        const zDir = Math.abs(perpz) > 0.2 ? sgn(perpz) : 1;
        if (Math.abs(lat) > 0.25) aimZ = clamp(lat * 1.1, -1, 1) * zDir * (GOAL_HW - 0.38);
        else {
          const gk = team.opp.gk;
          aimZ = (gk.z > 0.15 ? -1 : gk.z < -0.15 ? 1 : (z0 > 0 ? -1 : 1)) * (GOAL_HW - 1.2);
        }
        aimY = k.type === 'finesse' ? 0.55 + power * 1.1 : 0.2 + power * 1.55;
      }
      aimY = clamp(aimY, 0.15, 2.1);
      if (k.type === 'chip') {
        tgtX = gx + side * 0.6; tgtZ = aimZ;
        const apex = 3.0 + gd * 0.07 + power * 1.2;
        vel = solveLob(x0, y0, z0, tgtX, tgtZ, apex, 0);
        const sig = (0.02 + (1 - p.r.sho) * 0.05) * pMul * bMul * errMul;
        [vel.vx, vel.vz] = rot2(vel.vx, vel.vz, gauss() * sig);
        vel.vy *= 1 + gauss() * 0.05;
        break;
      }
      let speed = (13.5 + 17.5 * power) * (0.8 + 0.24 * p.r.sho);
      if (k.type === 'finesse') speed *= 0.8;
      if (air) speed *= 0.92;
      speed = clamp(speed, 8, 35);
      top = k.type === 'finesse' ? 3 : 4 + power * 7;
      if (k.type === 'finesse') {
        const centerLat = (0 - aimZ) * perpz;         // lateral offset of goal centre from aim point
        spin = -sgn(centerLat || 1) * (30 + p.r.sho * 10);
      }
      vel = solveShot(x0, y0, z0, gx + side * 0.25, aimY, aimZ, speed, spin, top);
      const sigA = (0.014 + (1 - p.r.sho) * 0.05) * pMul * bMul * volleyMul * errMul * (1 + Math.abs(power - 0.62) * 0.8) * (k.type === 'finesse' ? 0.7 : 1);
      [vel.vx, vel.vz] = rot2(vel.vx, vel.vz, gauss() * sigA);
      vel.vy += gauss() * (0.25 + (1 - p.r.sho) * 0.7) * (0.6 + power * 0.6) * volleyMul * errMul;
      if (power > 0.86) vel.vy += (power - 0.86) * 26;
      if (air && b.y > 0.9) vel.vy += 0.8;
      tgtX = gx; tgtZ = aimZ;
      break;
    }
    default: return false;
  }

  b.owner = null; b.held = null;
  b.setVel(vel.vx, vel.vy, vel.vz, spin, top);
  b.lastTouch = p; b.intended = receiver;
  p.kickCD = 0.32;
  p.anim.touch = 1;
  g.onKick(p, k, receiver);
  const sp = Math.hypot(vel.vx, vel.vy, vel.vz);
  g.ev({ type: 'kick', v: sp, x: x0, z: z0 });
  return true;
}

// Instant redirect when the ball reaches the head.
export function headBall(g, p, mode, k) {
  const b = g.ball, team = p.team, side = team.side;
  const pMul = 1 + Math.max(0, 2.2 - nearestOppDist(g, p)) * 0.3;
  let vx, vy, vz, recv = null;
  if (mode === 'shot') {
    const gx = side * HL;
    let aimZ;
    if (k && k.stick) aimZ = clamp(k.sz * sgn(side) * 0 + k.sz, -1, 1) * (GOAL_HW - 0.6);
    else aimZ = (team.opp.gk.z > 0 ? -1 : 1) * rand(1.5, 3.1);
    const speed = 11 + p.r.phy * 4 + p.r.sho * 3 + (k ? (k.power || 0.5) * 3 : 2);
    const v = solveShot(b.x, b.y, b.z, gx, rand(0.2, 1.1), aimZ, speed, 0, 0);
    const sig = (0.05 + (1 - p.r.sho) * 0.07) * pMul;
    [v.vx, v.vz] = rot2(v.vx, v.vz, gauss() * sig);
    v.vy += gauss() * 0.9 - 0.3;
    vx = v.vx; vy = v.vy; vz = v.vz;
  } else if (mode === 'pass') {
    let dx = k && k.stick ? k.sx : side, dz = k && k.stick ? k.sz : 0;
    recv = choosePassTarget(g, p, dx, dz, 'ground');
    const tx = recv ? recv.x : b.x + dx * 10, tz = recv ? recv.z : b.z + dz * 10;
    const d = Math.hypot(tx - b.x, tz - b.z) || 1;
    const s = clamp(d * 0.75, 9, 16);
    vx = (tx - b.x) / d * s; vz = (tz - b.z) / d * s; vy = 2.2;
    [vx, vz] = rot2(vx, vz, gauss() * 0.12 * pMul);
  } else {
    // clearance: up and away from own goal
    const s = 12 + p.r.phy * 5;
    let dx = side, dz = sgn(b.z) * 0.6;
    const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
    [dx, dz] = rot2(dx, dz, gauss() * 0.35);
    vx = dx * s; vz = dz * s; vy = 5 + Math.random() * 3;
  }
  b.owner = null; b.held = null;
  b.setVel(vx, vy, vz, 0, 0);
  b.lastTouch = p; b.intended = recv;
  p.kickCD = 0.35;
  p.setState('header', 0.5);
  g.onKick(p, { type: mode === 'shot' ? 'headshot' : mode === 'pass' ? 'headpass' : 'clear' }, recv);
  g.ev({ type: 'header', v: Math.hypot(vx, vy, vz) });
}

// --- Tackles -----------------------------------------------------------------------------------------
export function standTackle(g, p, dirx, dirz) {
  if (p.state !== 'move') return;
  const b = g.ball;
  let dx = dirx, dz = dirz;
  if (dx === undefined) { dx = b.x - p.x; dz = b.z - p.z; }
  const d = Math.hypot(dx, dz) || 1;
  p.tk = { dx: dx / d, dz: dz / d, done: false, slide: false };
  p.yaw = Math.atan2(dx, dz);
  p.setState('tackle', 0.5);
  g.ev({ type: 'swipe' });
}

export function slideTackle(g, p, dirx, dirz) {
  if (p.state !== 'move') return;
  let dx = dirx, dz = dirz;
  const d = Math.hypot(dx, dz);
  if (d < 1e-3) { dx = p.fx; dz = p.fz; } else { dx /= d; dz /= d; }
  const sp = Math.max(Math.hypot(p.vx, p.vz) + 1.5, 6.8);
  p.vx = dx * sp; p.vz = dz * sp;
  p.yaw = Math.atan2(dx, dz);
  p.tk = { dx, dz, done: false, slide: true, ballFirst: false, hit: new Set() };
  p.setState('slide', 1.05);
  g.ev({ type: 'slide' });
}
