import { HL, HW, GOAL_HW, GOAL_H, BOX_D, BOX_HW, BALL_R, PEN_D } from './constants.js';
import { clamp, rand, sgn, segDist, lerp } from './util.js';
import { startKick, standTackle, slideTackle, oppDistTo, nearestOppDist, groundSpeedFor } from './actions.js';
import { faceToward } from './player.js';

// ---------- helpers ----------
export function goTo(p, x, z, urgency = 0.5, stop = 0.35) {
  const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d < stop) { p.mx = 0; p.mz = 0; p.sprintOn = false; return d; }
  const mag = urgency >= 0.9 ? 1 : clamp(d / (urgency > 0.6 ? 3 : 7), 0.18, urgency > 0.6 ? 1 : 0.85);
  p.mx = dx / d * mag; p.mz = dz / d * mag;
  let sprint = (urgency >= 0.9 && d > 1.5) || (urgency > 0.7 && d > 9) || (urgency > 0.5 && d > 20);
  if (p.stamina < 0.3 && urgency < 0.9) sprint = false;
  if (p.stamina < 0.12) sprint = false;
  p.sprintOn = sprint;
  return d;
}

export function interceptInfo(g, p) {
  const b = g.ball, pr = g.pred;
  const v = p.maxSprint * (0.88 + 0.12 * p.stamina);
  const reach = 0.65, react = 0.12;
  const c = b.owner || b.held;
  if (c) { const d = Math.hypot(c.x - p.x, c.z - p.z); return { t: d / v, x: c.x, z: c.z }; }
  const cur = Math.hypot(p.vx, p.vz);
  for (let i = 0; i < pr.n; i++) {
    const s = pr.s[i];
    if (s.y > 2.0 && !p.isGK) continue;
    if (s.y > 2.6) continue;
    const d = Math.hypot(s.x - p.x, s.z - p.z) - reach;
    const tt = d <= 0 ? 0 : react + d / v + (cur < 2 ? 0.18 : 0);
    if (tt <= s.t) return { t: s.t, x: s.x, z: s.z };
  }
  const s = pr.s[pr.n - 1];
  const d = Math.hypot(s.x - p.x, s.z - p.z);
  return { t: Math.max(s.t, react + d / v), x: s.x, z: s.z };
}

function clearance(team, x, z) { return oppDistTo(team, x, z); }

// ---------- team shape ----------
export function shapeTarget(g, p, ctx) {
  const s = p.slot, side = p.team.side;
  const inP = ctx.shapePoss === p.team.idx;
  const bx = ctx.bx, bz = ctx.bz;
  const defLine = inP ? clamp(bx - 26, -34, 16) : clamp(bx - 19, -44, -4);
  const gaps = inP ? [0, 13, 28, 38] : [0, 8, 16, 23];
  let x = defLine + gaps[Math.max(0, s.line)];
  if (s.role === 'RB' || s.role === 'LB') x += inP ? 10 : 1.5;
  if (s.role === 'AM') x += 2;
  if ((s.role === 'RW' || s.role === 'LW') && inP) x += 3;
  const width = inP ? 31 : 22;
  let z = s.z * width + bz * (inP ? 0.18 : 0.33);
  if (inP && s.line >= 2) x = Math.max(Math.min(x, ctx.offLine - 0.7), Math.min(ctx.offLine - 0.7, bx + 6));
  if (!inP && s.line >= 2) x = Math.max(x, -30);
  x = clamp(x, -HL + 4, HL - 4);
  z = clamp(z, -HW + 1.5, HW - 1.5);
  return { x: x * side, z: z * side };
}

function buildCtx(g, team) {
  const b = g.ball, side = team.side;
  const oppXs = team.opp.players.map((o) => o.x * side).sort((a, c) => c - a);
  const offLine = Math.max(oppXs[1], b.x * side, 0);
  return { bx: b.x * side, bz: b.z * side, shapePoss: g.shapePoss, offLine };
}

// ---------- main ----------
export function updateAI(g, dt) {
  for (const team of g.teams) {
    const ctx = buildCtx(g, team);
    team.ctx = ctx;
    teamAI(g, team, ctx, dt);
  }
  officialsAI(g, dt);
}

function clearIntent(p) {
  p.mx = 0; p.mz = 0; p.sprintOn = false; p.faceOn = false; p.jockey = false; p.shield = false; p.speedCap = 99;
}

function teamAI(g, team, ctx, dt) {
  const b = g.ball;
  const cp = team.human ? team.cp : null;
  for (const p of team.players) if (p !== cp) clearIntent(p);
  const st = g.state;
  if (st === 'goal') { celebrateAI(g, team, cp); return; }
  if (st === 'kickoff') { for (const p of team.players) if (p !== cp) faceToward(p, b.x, b.z); gkPosition(g, team.gk); return; }
  if (st === 'restart' || st === 'stopped') { restartAI(g, team, ctx, cp, dt); return; }
  if (st !== 'play') return;

  gkAI(g, team.gk, ctx, dt);
  const outfield = team.players.slice(1);
  for (const p of team.players) p.ai.it = interceptInfo(g, p);
  const carrier = b.owner || b.held;
  if (carrier && carrier.team === team) {
    if (carrier !== cp) {
      if (!carrier.isGK) carrierAI(g, carrier, ctx, dt);
      else if (b.owner === carrier) gkFeetAI(g, carrier, ctx, dt);
    }
    // the three nearest teammates give the carrier short options; the rest hold shape or make runs
    const near = new Set(outfield.filter((q) => q !== carrier && q !== cp).sort((a, c) => Math.hypot(a.x - carrier.x, a.z - carrier.z) - Math.hypot(c.x - carrier.x, c.z - carrier.z)).slice(0, 3));
    for (const p of outfield) { if (p === carrier || p === cp) continue; supportAI(g, p, ctx, dt, carrier, near.has(p)); }
  } else if (carrier) {
    defendAI(g, team, ctx, dt, carrier, outfield, cp);
  } else {
    looseAI(g, team, ctx, dt, outfield, cp);
  }
}

// ---------- loose ball ----------
function looseAI(g, team, ctx, dt, outfield, cp) {
  const b = g.ball;
  const recv = b.intended && b.intended.team === team ? b.intended : null;
  const oppRecv = b.intended && b.intended.team !== team ? b.intended : null;
  const lastOpp = b.lastTouch && b.lastTouch.team !== team;
  let best = null, bt = 1e9, second = null, st2 = 1e9;
  for (const p of outfield) {
    if (p.state !== 'move' && p !== cp) continue;
    const t = p.ai.it.t;
    if (t < bt) { second = best; st2 = bt; bt = t; best = p; } else if (t < st2) { st2 = t; second = p; }
  }
  const cpBest = cp && best === cp;
  // a second man attacks the ball too when it's theirs to lose, or when the user is the first man
  const sendSecond = second && st2 < bt + 0.6 && (lastOpp || cpBest);
  // whoever is closest to the opponent's intended receiver closes him down as the ball travels
  let closer = null;
  if (oppRecv && lastOpp) {
    let cd = 1e9;
    for (const p of outfield) { if (p === cp || p === best || p === second || p.state !== 'move') continue; const d = Math.hypot(p.x - oppRecv.x, p.z - oppRecv.z); if (d < cd) { cd = d; closer = p; } }
    if (cd > 14) closer = null;
  }
  const marked = new Set();
  for (const p of outfield) {
    if (p === cp || p.state !== 'move') continue;
    if (p === recv || (p === best && !cpBest) || (p === second && sendSecond)) {
      const it = p.ai.it;
      goTo(p, it.x, it.z, 1, 0.05);
      p.sprintOn = it.t > 0.45;
      continue;
    }
    if (p === closer) {
      const gx = team.ownGoalX(), dx = gx - oppRecv.x, dz = -oppRecv.z, dd = Math.hypot(dx, dz) || 1;
      goTo(p, oppRecv.x + dx / dd * 1.6, oppRecv.z + dz / dd * 1.6, 1, 0.3);
      faceToward(p, b.x, b.z); if (Math.hypot(p.vx, p.vz) > 3) p.faceOn = false;
      continue;
    }
    if (p.ai.runTo && g.time < p.ai.runTo.t) { goTo(p, p.ai.runTo.x, p.ai.runTo.z, 1, 0.3); continue; }
    if (!lastOpp) { const t = avoidCrowd(g, p, shapeTarget(g, p, ctx)); goTo(p, t.x, t.z, 0.55); }
    else markOrShape(g, p, ctx, marked);
    faceToward(p, b.x, b.z);
    if (Math.hypot(p.vx, p.vz) > 2.5) p.faceOn = false;
  }
}

// ---------- in possession, off the ball ----------
function avoidCrowd(g, p, t) {
  let ox = 0, oz = 0;
  for (const o of p.team.opp.players) {
    const dx = t.x - o.x, dz = t.z - o.z, d = Math.hypot(dx, dz);
    if (d < 4 && d > 0.01) { ox += dx / d * (4 - d); oz += dz / d * (4 - d); }
  }
  for (const o of p.team.players) {
    if (o === p) continue;
    const dx = t.x - o.x, dz = t.z - o.z, d = Math.hypot(dx, dz);
    if (d < 6 && d > 0.01) { ox += dx / d * (6 - d) * 0.5; oz += dz / d * (6 - d) * 0.5; }
  }
  return { x: clamp(t.x + ox * 0.7, -HL + 2, HL - 2), z: clamp(t.z + oz * 0.7, -HW + 1, HW - 1) };
}

// Score a spot as a passing option: open, with a clear lane from the ball, near the player's role, onside.
function spotScore(g, p, carrier, ctx, x, z, near, base) {
  const team = p.team, side = team.side;
  const xT = x * side;
  if (Math.abs(x) > HL - 1.5 || Math.abs(z) > HW - 1.2) return -1e9;
  let s = 0;
  const open = oppDistTo(team, x, z);
  s += Math.min(open, 9) * 0.32;
  let lane = 9;
  for (const o of team.opp.players) {
    const sd = segDist(carrier.x, carrier.z, x, z, o.x, o.z);
    if (sd.t > 0.04 && sd.t < 0.97 && sd.d < lane) lane = sd.d;
  }
  s += Math.min(lane, 4) * (near ? 0.55 : 0.18);
  const dc = Math.hypot(x - carrier.x, z - carrier.z);
  if (near) s -= Math.abs(dc - 12) * 0.07; else if (dc < 8) s -= (8 - dc) * 0.25;
  s -= Math.hypot(x - base.x, z - base.z) * (near ? 0.06 : 0.11);
  const fwd = xT - carrier.x * side;
  s += fwd * (p.slot.line >= 1 ? 0.035 : 0.012);
  if (xT > ctx.offLine - 0.5) s -= 5;
  for (const m of team.players) {
    if (m === p || m === carrier) continue;
    const mx = m.ai.sup ? m.ai.sup.x : m.x, mz = m.ai.sup ? m.ai.sup.z : m.z;
    const d = Math.hypot(mx - x, mz - z);
    if (d < 7) s -= (7 - d) * 0.28;
  }
  return s;
}

function findSpace(g, p, ctx, carrier, near) {
  const base = shapeTarget(g, p, ctx);
  let best = base, bs = -1e9;
  const cands = [];
  for (const ox of [-9, -4.5, 0, 4.5, 9]) for (const oz of [-8, -4, 0, 4, 8]) cands.push([base.x + ox, base.z + oz]);
  if (near) {
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * Math.PI * 2;
      for (const r of [9, 14]) cands.push([carrier.x + Math.cos(a) * r, carrier.z + Math.sin(a) * r]);
    }
  }
  for (const [x, z] of cands) {
    const sc = spotScore(g, p, carrier, ctx, x, z, near, base);
    if (sc > bs) { bs = sc; best = { x, z }; }
  }
  return { x: clamp(best.x, -HL + 2, HL - 2), z: clamp(best.z, -HW + 1, HW - 1) };
}

function supportAI(g, p, ctx, dt, carrier, near = false) {
  const b = g.ball, side = p.team.side, team = p.team;
  if (p.state !== 'move') return;
  if (p.ai.runTo && g.time < p.ai.runTo.t && !carrier.isGK) {
    goTo(p, p.ai.runTo.x, p.ai.runTo.z, 1, 0.4);
    if (Math.hypot(p.ai.runTo.x - p.x, p.ai.runTo.z - p.z) < 0.6) p.ai.runTo = null;
    return;
  }
  const cX = carrier.x * side, pX = p.x * side;
  if (!carrier.isGK) {
    if (p.ai.run) {
      const r = p.ai.run;
      if (g.time > r.until) p.ai.run = null;
      else {
        // stay level with the last defender until the run is "on", then go
        let rx = r.x, rz = r.z;
        if (r.hold && g.time < r.go) { rx = Math.min(r.x * side, ctx.offLine - 0.6) * side; }
        goTo(p, rx, rz, 1, 0.5); faceToward(p, b.x, b.z); p.faceOn = false; return;
      }
    }
    p.ai.runCheck -= dt;
    if (p.ai.runCheck <= 0) {
      p.ai.runCheck = rand(0.6, 1.3);
      const carrierFacingFwd = carrier.fx * side > 0.1;
      const space = oppDistTo(team, carrier.x, carrier.z) > 3;
      const humanBoost = team.human && carrier === team.cp ? 1.8 : 1.15;
      const s = p.slot;
      // runs in behind from the front line and the No.10
      if (s.line >= 2 && cX > -32 && pX < ctx.offLine - 0.3 && pX > cX - 12 && (carrierFacingFwd || space) && Math.random() < 0.42 * humanBoost) {
        const rx = Math.min(HL - 6, ctx.offLine + rand(6, 12));
        const rz = clamp(lerp(p.z * side, Math.sign(p.z * side || 1) * 7, 0.45) + rand(-3, 3), -HW + 4, HW - 4);
        p.ai.run = { x: rx * side, z: rz * side, until: g.time + rand(1.8, 2.8), hold: true, go: g.time + rand(0.15, 0.5) };
      } else if (s.line === 0 && Math.abs(s.z) > 0.6 && Math.sign(carrier.z * side) === Math.sign(s.z) && Math.abs(carrier.z) > 14 && carrier.slot.line >= 2 && pX < cX && Math.random() < 0.35 * humanBoost) {
        // full-back overlap outside the winger
        const rx = Math.min(HL - 8, cX + rand(7, 11)), rz = Math.sign(s.z) * (HW - 3);
        p.ai.run = { x: rx * side, z: rz * side, until: g.time + rand(2.2, 3) };
      } else if (s.role === 'ST' && oppDistTo(team, p.x, p.z, true) < 2.2 && cX < pX - 12 && Math.random() < 0.3) {
        // striker drops short to receive to feet
        const rx = cX + rand(9, 13), rz = clamp(carrier.z * side * 0.6, -HW + 6, HW - 6);
        p.ai.run = { x: rx * side, z: rz * side, until: g.time + rand(1.2, 1.8) };
      }
    }
  }
  p.ai.supT = (p.ai.supT ?? 0) - dt;
  if (p.ai.supT <= 0 || !p.ai.sup) { p.ai.supT = rand(0.35, 0.6); p.ai.sup = findSpace(g, p, ctx, carrier, near); }
  const t = p.ai.sup;
  const d = Math.hypot(t.x - p.x, t.z - p.z);
  const behindPlay = (t.x - p.x) * side > 8 && p.slot.line >= 1;   // needs to get up the pitch
  goTo(p, t.x, t.z, behindPlay ? 0.95 : d > 10 ? 0.75 : 0.55, 0.4);
  faceToward(p, b.x, b.z);
  if (Math.hypot(p.vx, p.vz) > 3) p.faceOn = false;
}

// ---------- defending ----------
function defendAI(g, team, ctx, dt, carrier, outfield, cp) {
  const b = g.ball;
  const cx = carrier.x + carrier.vx * 0.35, cz = carrier.z + carrier.vz * 0.35;
  const ranked = outfield.filter((p) => p !== cp && (p.state === 'move' || p.state === 'tackle'))
    .map((p) => ({ p, t: Math.hypot(p.x - cx, p.z - cz) / p.maxSprint }))
    .sort((a, c) => a.t - c.t);
  const presser = ranked[0] ? ranked[0].p : null;
  const cover = ranked[1] ? ranked[1].p : null;
  const cpDist = cp ? Math.hypot(cp.x - cx, cp.z - cz) : 99;
  const marked = new Set();
  const D = g.diffFor(team);
  let mode = D.press === 0 ? 'contain' : 'press';
  if (team.human) mode = cpDist < 3.5 && !team.press ? 'support' : 'press';
  if (carrier.isGK) mode = 'drop';
  const trap = (!team.human && D.press >= 2 && mode === 'press') || team.human;
  for (const p of outfield) {
    if (p === cp || p.state !== 'move') continue;
    if (mode !== 'drop' && p === presser) { pressAI(g, p, carrier, mode, dt); continue; }
    if (mode !== 'drop' && p === presser && mode === 'support') { pressAI(g, p, carrier, 'support', dt); continue; }
    if (mode !== 'drop' && p === cover) { if (trap) laneAI(g, p, carrier); else coverAI(g, p, carrier); continue; }
    markOrShape(g, p, ctx, marked, trap);
  }
}

function pressAI(g, p, carrier, mode, dt) {
  const team = p.team, b = g.ball;
  const gx = team.ownGoalX();
  const dx = gx - carrier.x, dz = -carrier.z, dd = Math.hypot(dx, dz) || 1;
  const nx = dx / dd, nz = dz / dd;
  const standoff = mode === 'press' ? 1.1 : mode === 'support' ? 2.0 : mode === 'contain' ? 2.6 : 5.5;
  const tx = carrier.x + nx * standoff + carrier.vx * 0.22, tz = carrier.z + nz * standoff + carrier.vz * 0.22;
  const d = Math.hypot(tx - p.x, tz - p.z);
  goTo(p, tx, tz, d > 3 ? 1 : 0.7, 0.12);
  p.sprintOn = d > 2.2 && (p.stamina > 0.15 || d < 12);
  const dcar = Math.hypot(carrier.x - p.x, carrier.z - p.z);
  if (dcar < 3.2) { faceToward(p, carrier.x, carrier.z); p.jockey = dcar < 1.8 && mode === 'press'; }
  const D = g.diffFor(team);
  p.ai.tackleT -= dt;
  if (mode === 'contain') {
    // easy CPU: only nicks it when the attacker loses it right in front of him
    const db = Math.hypot(b.x - p.x, b.z - p.z);
    if (!team.human && p.ai.tackleT <= 0 && db < 1.1 && Math.hypot(b.x - carrier.x, b.z - carrier.z) > 0.75) { p.ai.tackleT = rand(0.8, 1.6); if (Math.random() < 0.35) standTackle(g, p); }
    return;
  }
  if (mode === 'support') { if (p.ai.tackleT <= 0 && Math.hypot(b.x - p.x, b.z - p.z) < 1.4 && Math.random() < 0.25) { p.ai.tackleT = rand(0.8, 1.4); standTackle(g, p); } return; }
  if (mode !== 'press') return;
  const db = Math.hypot(b.x - p.x, b.z - p.z);
  if (p.ai.tackleT <= 0 && db < 1.75 && p.state === 'move' && !carrier.isGK) {
    p.ai.tackleT = rand(0.45, 0.95) / D.tackle;
    const exposed = Math.hypot(b.x - carrier.x, b.z - carrier.z) > 0.62;
    // smarter defenders wait for a heavy touch instead of diving in
    const patience = D.press >= 2 ? 0.15 : 0.32;
    const chance = (exposed ? 0.75 : patience) * (0.5 + p.r.def * 0.55);
    if (Math.random() < chance) {
      const behind = (carrier.fx * (p.x - carrier.x) + carrier.fz * (p.z - carrier.z)) < -0.3;
      if (carrier.speed() > 5.5 && behind && Math.random() < 0.12) slideTackle(g, p, b.x - p.x, b.z - p.z);
      else standTackle(g, p);
    }
  }
}

function coverAI(g, p, carrier) {
  const team = p.team, gx = team.ownGoalX(), b = g.ball;
  const dx = gx - carrier.x, dz = -carrier.z, dd = Math.hypot(dx, dz) || 1;
  const tx = carrier.x + dx / dd * 7, tz = carrier.z + dz / dd * 7;
  goTo(p, tx, tz, 0.7, 0.3);
  faceToward(p, b.x, b.z);
}

function laneAI(g, p, carrier) {
  // stand in the passing lane to the carrier's most obvious outlet
  const b = g.ball;
  let best = null, bs = -1e9;
  for (const t of carrier.team.players) {
    if (t === carrier || t.isGK) continue;
    const d = Math.hypot(t.x - carrier.x, t.z - carrier.z);
    if (d < 4 || d > 24) continue;
    const s = -d * 0.05 + Math.min(8, oppDistTo(carrier.team, t.x, t.z)) * 0.2;
    if (s > bs) { bs = s; best = t; }
  }
  if (!best) { coverAI(g, p, carrier); return; }
  const tx = carrier.x + (best.x - carrier.x) * 0.42, tz = carrier.z + (best.z - carrier.z) * 0.42;
  goTo(p, tx, tz, 0.8, 0.3);
  faceToward(p, b.x, b.z);
}

function markOrShape(g, p, ctx, marked, front = false) {
  const b = g.ball;
  let tgt = shapeTarget(g, p, ctx);
  const gx = p.team.ownGoalX();
  let best = null, bd = 1e9;
  for (const o of p.team.opp.players) {
    if (o.isGK || marked.has(o) || o === b.owner) continue;
    const d = Math.hypot(o.x - tgt.x, o.z - tgt.z);
    if (d < bd) { bd = d; best = o; }
  }
  if (best && bd < 11) {
    marked.add(best);
    const dx = gx - best.x, dz = -best.z, dd = Math.hypot(dx, dz) || 1;
    let mx = best.x + dx / dd * 1.7, mz = best.z + dz / dd * 1.7;
    if (front) {
      // read the pass: shade toward the ball side of the man
      const bx = b.x - best.x, bz = b.z - best.z, bl = Math.hypot(bx, bz) || 1;
      mx = best.x + (dx / dd * 0.9 + bx / bl * 1.0); mz = best.z + (dz / dd * 0.9 + bz / bl * 1.0);
    }
    const w = clamp(1 - bd / 11, 0, 0.8) * (p.slot.line === 0 ? 0.85 : 1);
    tgt = { x: lerp(tgt.x, mx, w), z: lerp(tgt.z, mz, w) };
  }
  const side = p.team.side;
  const caughtUpfield = (p.x - b.x) * side > 3 && (p.x - tgt.x) * side > 6;
  const dT = Math.hypot(tgt.x - p.x, tgt.z - p.z);
  goTo(p, tgt.x, tgt.z, caughtUpfield ? 1 : dT > 12 ? 0.8 : 0.6);
  faceToward(p, b.x, b.z);
  if (Math.hypot(p.vx, p.vz) > 3.5) p.faceOn = false;
}

// ---------- CPU ball carrier ----------
function carrierAI(g, p, ctx, dt) {
  const a = p.ai;
  a.hold += dt; a.decT -= dt;
  if (p.state !== 'move') return;
  if (a.decT <= 0) {
    a.decT = rand(0.16, 0.3) * g.diffFor(p.team).dec;
    decideCarrier(g, p, ctx);
    if (p.state !== 'move') return;
  }
  p.mx = a.dx * a.mag; p.mz = a.dz * a.mag; p.sprintOn = a.sprint;
  if (a.shieldOn) {
    let n = null, nd = 99;
    for (const o of p.team.opp.players) { const d = Math.hypot(o.x - p.x, o.z - p.z); if (d < nd) { nd = d; n = o; } }
    if (n && nd < 3) { p.shield = true; faceToward(p, 2 * p.x - n.x, 2 * p.z - n.z); }
  }
}

function bestDribble(g, p, press) {
  const side = p.team.side;
  let best = null;
  for (let k = -5; k <= 5; k++) {
    const ang = k * Math.PI / 10;
    const dx = Math.cos(ang) * side, dz = Math.sin(ang);
    const c4 = clearance(p.team, p.x + dx * 4, p.z + dz * 4);
    const c8 = clearance(p.team, p.x + dx * 8, p.z + dz * 8);
    let s = Math.cos(ang) * 0.5 + Math.min(c4, 6) * 0.1 + Math.min(c8, 8) * 0.045;
    const fx = p.x + dx * 7, fz = p.z + dz * 7;
    if (Math.abs(fz) > HW - 1.5) s -= 1;
    if (Math.abs(fx) > HL - 1) s -= 0.8;
    if (!best || s > best.score) best = { type: 'dribble', score: s, dx, dz, c4 };
  }
  const pX = p.x * side;
  best.score = best.score * 0.62 - 0.12 - Math.max(0, 2.3 - press) * 0.45 * (1.15 - p.r.dri * 0.6) - (pX < -32 ? 0.35 : 0);
  best.sprint = best.c4 > 3.5 && p.stamina > 0.25;
  return best;
}

function laneRisk(g, p, tx, tz, speed) {
  const d = Math.hypot(tx - p.x, tz - p.z);
  let risk = 0;
  for (const o of p.team.opp.players) {
    const sd = segDist(p.x, p.z, tx, tz, o.x, o.z);
    if (sd.t < 0.02) continue;
    const ballT = sd.t * d / speed + 0.05;
    const oT = Math.max(0, sd.d - 0.9) / 5.6 + (sd.d < 1.1 ? 0 : 0.15);
    if (oT < ballT) risk += (ballT - oT) + 0.3;
  }
  return risk;
}

function passEval(g, p, t, D) {
  if (t.state !== 'move' && t.state !== 'stumble') return null;
  const side = p.team.side;
  const tx = t.x + t.vx * 0.5, tz = t.z + t.vz * 0.5;
  const d = Math.hypot(tx - p.x, tz - p.z);
  if (d < 5 || d > 44) return null;
  if (g.offsidePos(t)) return null;
  const tX = tx * side, pX = p.x * side;
  const power = clamp(d / 38, 0.25, 0.85), vf = 11 + power * 8;
  const speed = (groundSpeedFor(d, vf) + vf) / 2;
  const risk = laneRisk(g, p, tx, tz, speed);
  const open = clearance(p.team, tx, tz);
  let s = (tX - pX) * 0.042 * D.vision + Math.min(open, 9) * 0.075 - risk * 1.3 * D.risk - d * 0.006 - 0.05;
  if (t.isGK) s -= 0.8;
  if (tX > HL - 17 && Math.abs(tz) < BOX_HW) s += 0.25;
  if (pX < -30 && tX < pX) s -= 0.35;
  // don't just give it straight back to the man who passed it, unless under pressure
  if (t === p.ai.from && g.time - (p.ai.fromT || 0) < 3 && nearestOppDist(g, p) > 2) s -= 0.4;
  // switch the play to an open far-side runner
  if (Math.abs(tz - p.z) > 24 && open > 8) s += 0.22 * D.vision;
  let type = 'pass';
  if (risk > 0.3 && d > 14 && !t.isGK) {
    // a lofted ball only works if the receiver gets to the drop before anyone else
    const T = 0.9 + d / 22;
    const rT = Math.hypot(t.x - tx, t.z - tz) / t.maxSprint;
    let contest = 0;
    for (const o of p.team.opp.players) {
      const oT = Math.hypot(o.x - tx, o.z - tz) / 5.6;
      if (oT < T + 0.25 && oT < rT + 0.35) contest += (T + 0.25 - oT) + 0.4;
    }
    const ls = (tX - pX) * 0.042 * D.vision + Math.min(open, 9) * 0.07 - 0.62 - d * 0.004 - contest * 1.1 * D.risk;
    if (ls > s && contest < 0.01 && open > 5) { s = ls; type = 'lob'; }
  }
  return { type, score: s, receiver: t, power };
}

function throughEval(g, p, t, D) {
  if (t.isGK || t.slot.line < 1 || t.state !== 'move') return null;
  const side = p.team.side;
  const tX = t.x * side, pX = p.x * side;
  if (tX < pX - 3) return null;
  if (g.offsidePos(t)) return null;
  if (nearestOppDist(g, p) < 1.3) return null;
  const fwdV = t.vx * side;
  const lead = 6 + Math.max(0, fwdV) * 0.8;
  const sx = tX + lead, sz = (t.z + t.vz * 0.6) * side;
  if (sx > HL - 3.5 || Math.abs(sz) > HW - 2) return null;
  const spx = sx * side, spz = sz * side;
  if (oppDistTo(p.team, spx, spz, true) < 4) return null;
  const gk = p.team.opp.gk;
  if (Math.hypot(gk.x - spx, gk.z - spz) < 7.5) return null;
  const d = Math.hypot(spx - p.x, spz - p.z);
  if (d > 42 || d < 8 || sx < pX + 4) return null;
  // race to the spot: the runner has to get there clearly before the nearest defender
  const tR = Math.hypot(t.x - spx, t.z - spz) / Math.max(6, t.maxSprint * 0.9);
  let tD = 1e9;
  for (const o of p.team.opp.players) { if (o.isGK) continue; tD = Math.min(tD, Math.hypot(o.x - spx, o.z - spz) / Math.max(6, o.maxSprint * 0.9) + 0.2); }
  if (tR > tD - 0.25) return null;
  const risk = laneRisk(g, p, spx, spz, (groundSpeedFor(d, 10) + 10) / 2);
  if (risk > 0.45) return null;
  const s = ((sx - pX) * 0.05 + 0.3 + Math.max(0, fwdV) * 0.05) * D.vision - risk * 1.7 * D.risk;
  return { type: 'through', score: s, receiver: t, target: { x: spx, z: spz }, power: 0.5 };
}

function shotEval(g, p) {
  const side = p.team.side, gx = side * HL;
  const ax = Math.abs(gx - p.x);
  const d = Math.hypot(gx - p.x, p.z);
  if (d > 30 || p.x * side < 0) return null;
  const a1 = Math.atan2(GOAL_HW - p.z, ax), a2 = Math.atan2(-GOAL_HW - p.z, ax);
  const ang = Math.abs(a1 - a2);
  if (ang < 0.1) return null;
  let blockers = 0;
  for (const o of p.team.opp.players) {
    if (o.isGK) continue;
    const sd = segDist(p.x, p.z, gx, 0, o.x, o.z);
    if (sd.d < 1.0 && sd.t > 0.03) blockers++;
  }
  const gk = p.team.opp.gk;
  const aimZ = (gk.z > 0 ? -1 : 1) * (GOAL_HW - 0.5) * rand(0.62, 1);
  const q = ang * 3.0 - d * 0.04 + p.r.sho * 0.45 - blockers * 0.4 + (d < 12 ? 0.45 : 0) + (d < 20 ? 0.2 : 0) - 0.05;
  const type = d < 22 && d > 9 && Math.random() < 0.3 ? 'finesse' : (d < 13 && Math.random() < 0.08 && Math.hypot(gk.x - gx, gk.z) > 4 ? 'chip' : 'shot');
  return { type, score: q * 1.25, aimZ, aimY: rand(0.25, 1.6), power: clamp(0.5 + d / 60, 0.52, 0.84) };
}

function crossEval(g, p) {
  const side = p.team.side, pX = p.x * side;
  if (pX < HL - 30 || Math.abs(p.z) < BOX_HW - 5) return null;
  let n = 0, best = null, bs = -1;
  for (const t of p.team.players) {
    if (t === p || t.isGK) continue;
    const tX = t.x * side;
    if (tX > HL - 17 && Math.abs(t.z) < 13) {
      n++;
      const o = clearance(p.team, t.x, t.z);
      if (o > bs) { bs = o; best = t; }
    }
  }
  if (!n) return null;
  return { type: 'cross', score: 0.55 + n * 0.22 + Math.min(bs, 4) * 0.08 + (pX > HL - 14 ? 0.35 : 0), receiver: best, power: 0.55 };
}

function decideCarrier(g, p, ctx) {
  const team = p.team, side = team.side;
  const D = g.diffFor(team);
  const press = nearestOppDist(g, p);
  let best = bestDribble(g, p, press);
  best.score += (Math.random() - 0.5) * D.noise;
  const sh = shotEval(g, p);
  if (sh) { sh.score += (Math.random() - 0.5) * D.noise; if (sh.score > best.score) best = sh; }
  const minHold = press < 2.2 ? 0.12 : p.ai.minHold * (D.hold / 0.45);
  if (p.ai.hold > minHold) {
    for (const t of team.players) {
      if (t === p) continue;
      const o = passEval(g, p, t, D);
      if (o) { o.score += (Math.random() - 0.5) * D.noise; if (o.score > best.score) best = o; }
      const th = throughEval(g, p, t, D);
      if (th) { th.score += (Math.random() - 0.5) * D.noise; if (th.score > best.score) best = th; }
    }
    const cr = crossEval(g, p);
    if (cr && cr.score > best.score) best = cr;
  }
  // panic clearance deep in own half under pressure
  if (best.type === 'dribble' && press < 1.2 && p.x * side < -38 && best.score < 0) {
    best = { type: 'clear', power: 0.7, dx: side, dz: sgn(p.z) * 0.5 };
  }
  const a = p.ai;
  a.shieldOn = false;
  if (best.type === 'dribble') {
    a.dx = best.dx; a.dz = best.dz; a.mag = 1; a.sprint = best.sprint;
    if (press < 1.5 && p.r.dri < 0.5) a.sprint = false;
    // boxed in with nothing on: protect it and wait for support
    if (press < 1.5 && best.score < -0.15 && a.hold < 1.6) { a.mag = 0.3; a.sprint = false; a.shieldOn = true; }
    return;
  }
  let dx, dz;
  if (best.target) { dx = best.target.x - p.x; dz = best.target.z - p.z; }
  else if (best.receiver) { dx = best.receiver.x - p.x; dz = best.receiver.z - p.z; }
  else if (best.type === 'shot' || best.type === 'finesse' || best.type === 'chip') { dx = side * HL - p.x; dz = (best.aimZ || 0) - p.z; }
  else { dx = best.dx ?? side; dz = best.dz ?? 0; }
  startKick(g, p, { type: best.type, power: best.power, dx, dz, receiver: best.receiver || null, target: best.target, aimZ: best.aimZ, aimY: best.aimY, errMul: 1 });
  a.hold = 0;
}

// keeper with the ball at his feet (back pass, collected outside the box)
function gkFeetAI(g, gk, ctx, dt) {
  const a = gk.ai; a.hold += dt;
  if (gk.state !== 'move') return;
  const team = gk.team, side = team.side;
  const press = nearestOppDist(g, gk);
  gk.mx = 0; gk.mz = 0;
  if (a.hold < 0.35 && press > 4) return;
  let best = null, bs = -1e9;
  for (const t of team.players) {
    if (t === gk) continue;
    const o = passEval(g, gk, t, g.diffFor(team));
    if (o && o.type === 'pass' && o.score > bs) { bs = o.score; best = o; }
  }
  if (best && bs > -0.2 && (press > 2.5 || bs > 0.3)) {
    startKick(g, gk, { type: 'pass', power: best.power, receiver: best.receiver, dx: best.receiver.x - gk.x, dz: best.receiver.z - gk.z });
  } else {
    const fw = team.players.slice(7);
    const r = fw[Math.floor(Math.random() * fw.length)];
    startKick(g, gk, { type: 'gkkick', power: 0.75, receiver: r, dx: r.x - gk.x, dz: r.z - gk.z });
  }
  a.hold = 0;
}

// ---------- goalkeeper ----------
export function gkPosition(g, gk) {
  const team = gk.team, side = team.side, b = g.ball;
  const gx = -side * HL;
  const dx = b.x - gx, dz = b.z, d = Math.hypot(dx, dz) || 1;
  const out = d > 35 ? clamp(2 + (d - 35) * 0.16, 2, 10) : clamp(0.7 + d * 0.05, 0.7, 2.4);
  let tx = gx + dx / d * out, tz = dz / d * out;
  tz = clamp(tz, -GOAL_HW + 0.5, GOAL_HW - 0.5) * (d > 35 ? 1.4 : 1);
  if (tx * side < -HL + 0.4) tx = (-HL + 0.4) * side;
  goTo(gk, tx, tz, 0.6, 0.12);
  faceToward(gk, b.x, b.z);
  gk.anim.ready = d < 32;
}

function gkAI(g, gk, ctx, dt) {
  const team = gk.team, side = team.side, b = g.ball;
  gk.saving = false;
  if (gk.state !== 'move') return;
  if (team.human && team.cp === gk) return;
  const gx = -side * HL;
  if (gk.ai.penDive) {
    if (g.time >= gk.ai.penDive.at) { const pd = gk.ai.penDive; gk.ai.penDive = null; if (pd.dir !== 0) startDive(g, gk, pd.dir, pd.h, 4.6 + gk.r.gk); else gk.saving = true; }
    return;
  }
  if (shotReact(g, gk, dt)) return;
  if (!b.owner && !b.held) {
    const it = gk.ai.it;
    const inBox = Math.abs(it.x - gx) < BOX_D - 1 && Math.abs(it.z) < BOX_HW - 1;
    if (inBox) {
      let oppBest = 99;
      for (const o of team.opp.players) if (o.ai.it.t < oppBest) oppBest = o.ai.it.t;
      let ownBest = 99;
      for (const o of team.players) if (o !== gk && o.ai.it.t < ownBest) ownBest = o.ai.it.t;
      const lastOpp = b.lastTouch && b.lastTouch.team !== team;
      if (it.t < oppBest - 0.12 && (it.t < ownBest + 0.25 || Math.abs(it.x - gx) < 7) && (lastOpp || Math.abs(it.x - gx) < 6)) {
        goTo(gk, it.x, it.z, 1, 0.05); gk.sprintOn = true; return;
      }
    }
  }
  const carrier = b.owner;
  if (carrier && carrier.team !== team) {
    const dc = Math.hypot(carrier.x - gx, carrier.z);
    let rush = team.human && team.gkRush;
    if (!rush && dc < 15 && Math.abs(carrier.z) < BOX_HW) {
      let between = false;
      for (const o of team.players) { if (o === gk) continue; const sd = segDist(carrier.x, carrier.z, gx, 0, o.x, o.z); if (sd.d < 1.6) { between = true; break; } }
      rush = !between && dc < 12;
    }
    if (rush) {
      const tx = carrier.x + (gx - carrier.x) * 0.15, tz = carrier.z * 0.85;
      goTo(gk, tx, tz, 1, 0.1); gk.sprintOn = true; faceToward(gk, carrier.x, carrier.z); gk.anim.ready = true;
      if (Math.hypot(b.x - gk.x, b.z - gk.z) < 1.6 && Math.random() < 0.08) slideTackle(g, gk, b.x - gk.x, b.z - gk.z);
      return;
    }
  }
  gkPosition(g, gk);
}

export function startDive(g, gk, dirZ, h, speed) {
  gk.setState('dive', 1.3);
  gk.dive = { dz: dirZ, h, speed, t: 0 };
  gk.anim.side = Math.sign(dirZ * Math.sin(gk.yaw)) || 1;
  gk.anim.h = h;
  gk.saveCD = 0;
}

function shotReact(g, gk, dt) {
  const b = g.ball, side = gk.team.side, gx = -side * HL;
  if (b.owner || b.held) { gk.ai.react = null; return false; }
  const toward = -b.vx * side;
  if (toward < 4 || b.speed < 7) { gk.ai.react = null; return false; }
  const pr = g.pred;
  let hit = null, goalHit = null;
  for (let i = 0; i < pr.n; i++) {
    const s = pr.s[i];
    if (!hit && (s.x - gk.x) * (-side) >= 0) hit = s;
    if ((s.x - gx) * (-side) >= 0) { goalHit = s; break; }
  }
  if (!hit || !goalHit) return false;
  if (Math.abs(goalHit.z) > GOAL_HW + 1.3 || goalHit.y > GOAL_H + 0.9) return false;
  if (hit.t > 1.9) return false;
  const D = g.diffFor(gk.team);
  if (!gk.ai.react) gk.ai.react = { t0: g.time, delay: (0.12 + (1 - gk.r.gk) * 0.18 + rand(0, 0.08) + (Math.abs(b.side) > 15 ? 0.1 : 0)) * D.react };
  gk.anim.ready = true;
  if (g.time - gk.ai.react.t0 < gk.ai.react.delay) { faceToward(gk, b.x, b.z); return true; }
  const dz = hit.z - gk.z;
  if (hit.t > 0.5 && !(Math.abs(dz) < 0.6 && hit.y < 1.95)) {
    // too early to commit: shuffle across into the line and stay set
    gk.mx = 0; gk.mz = clamp(dz * 1.5, -1, 1); gk.speedCap = 1.5; gk.saving = true;
    faceToward(gk, b.x, b.z);
    return true;
  }
  if (Math.abs(dz) < 0.6 && hit.y < 1.95) {
    gk.saving = true;
    gk.mx = 0; gk.mz = clamp(dz * 3, -1, 1); gk.speedCap = 3;
    faceToward(gk, b.x, b.z);
    return true;
  }
  const speed = clamp(Math.abs(dz) / Math.max(0.2, hit.t * 0.9), 2.0, (2.1 + gk.r.gk * 0.8) * D.gk);
  startDive(g, gk, sgn(dz), clamp(hit.y, 0.15, 2.35), speed);
  gk.ai.react = null;
  return true;
}

export function gkDistribute(g, gk) {
  const team = gk.team, side = team.side;
  let best = null, bs = -1;
  for (const t of team.players.slice(1, 7)) {
    const d = Math.hypot(t.x - gk.x, t.z - gk.z);
    if (d < 8 || d > 38) continue;
    const o = oppDistTo(team, t.x, t.z);
    if (o > bs) { bs = o; best = t; }
  }
  if (best && bs > 7 && Math.random() < 0.7) {
    startKick(g, gk, { type: 'gkthrow', receiver: best, power: 0.5, dx: best.x - gk.x, dz: best.z - gk.z });
  } else {
    const fw = team.players.slice(7);
    const r = fw[Math.floor(Math.random() * fw.length)];
    startKick(g, gk, { type: 'gkkick', receiver: r, power: 0.8, dx: r.x - gk.x, dz: r.z - gk.z });
  }
}

// ---------- set pieces & stoppages ----------
function restartAI(g, team, ctx, cp, dt) {
  const b = g.ball;
  const r = g.restart;
  for (const p of team.players) {
    if (p === cp) continue;
    if (r && p === r.taker) { p.mx = 0; p.mz = 0; continue; }
    if (p.fixed) { goTo(p, p.fixed.x, p.fixed.z, 0.6, 0.25); faceToward(p, b.x, b.z); if (Math.hypot(p.vx, p.vz) > 2) p.faceOn = false; continue; }
    if (p.isGK) { gkPosition(g, p); continue; }
    const t = shapeTarget(g, p, ctx);
    goTo(p, t.x, t.z, g.state === 'stopped' ? 0.35 : 0.5);
    faceToward(p, b.x, b.z);
    if (Math.hypot(p.vx, p.vz) > 2) p.faceOn = false;
  }
}

function celebrateAI(g, team, cp) {
  const lg = g.lastGoal;
  if (!lg) return;
  const scorer = lg.scorerP;
  const scoring = lg.team === team.idx;
  for (const p of team.players) {
    if (scoring) {
      if (p === scorer) {
        const cx = team.side * (HL - 4), cz = sgn(p.z || 1) * (HW - 4);
        goTo(p, cx, cz, 0.95, 1.5);
        p.sprintOn = Math.hypot(cx - p.x, cz - p.z) > 4;
        if (p.state === 'move') p.setState('celebrate', 99);
      } else if (scorer && !p.isGK) {
        goTo(p, scorer.x, scorer.z, 0.75, 2.2);
      } else goTo(p, p.x, p.z, 0.1, 1);
    } else {
      const t = { x: p.x * 0.97, z: p.z * 0.97 };
      goTo(p, t.x, t.z, 0.2, 0.5);
    }
  }
}

function officialsAI(g, dt) {
  const b = g.ball;
  const [ref, l1, l2] = g.officials;
  const tx = clamp(b.x - 9 * sgn(b.vx || 1) * 0.6, -HL + 8, HL - 8), tz = clamp(b.z * 0.55 + (b.z > 0 ? -9 : 9), -HW + 4, HW - 4);
  moveOfficial(ref, tx, tz, dt, 5.6);
  // linesmen follow the second-last defender in their half
  const leftTeam = g.teams.find((t) => t.side === 1);   // defends x<0
  const rightTeam = g.teams.find((t) => t.side === -1); // defends x>0
  const lx = Math.min(0, Math.min(b.x, secondLast(leftTeam)));
  const rx = Math.max(0, Math.max(b.x, secondLast(rightTeam)));
  moveOfficial(l1, clamp(lx, -HL, 0), -HW - 1.4, dt, 6);
  moveOfficial(l2, clamp(rx, 0, HL), HW + 1.4, dt, 6);
}
function secondLast(team) {
  const xs = team.players.map((p) => p.x * team.side).sort((a, c) => a - c);
  return xs[1] * team.side;
}
function moveOfficial(o, tx, tz, dt, vmax) {
  const dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz);
  const want = d < 0.5 ? 0 : Math.min(vmax, d * 0.9);
  const tvx = d > 0 ? dx / d * want : 0, tvz = d > 0 ? dz / d * want : 0;
  const k = 1 - Math.exp(-4 * dt);
  o.vx += (tvx - o.vx) * k; o.vz += (tvz - o.vz) * k;
  o.x += o.vx * dt; o.z += o.vz * dt;
  const sp = Math.hypot(o.vx, o.vz);
  if (sp > 0.4) o.yaw = Math.atan2(o.vx, o.vz);
  o.anim.spd = sp;
  o.anim.phase += dt * Math.PI * sp / (0.72 + sp * 0.085);
  o.anim.type = sp > 0.3 ? 'run' : 'idle';
}
