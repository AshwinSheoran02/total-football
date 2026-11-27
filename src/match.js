import { HL, HW, BOX_D, BOX_HW, PEN_D, CIRCLE_R, BALL_R, GOAL_HW, SIX_D } from './constants.js';
import { clamp, rand, sgn } from './util.js';
import { startKick, oppDistTo, choosePassTarget } from './actions.js';
import { gkDistribute } from './ai.js';

const HALF_END = (g) => (g.half === 1 ? 2700 : 5400);

// ---------------- kickoff ----------------
export function setupKickoff(g, kt) {
  g.state = 'kickoff'; g.stateT = 0; g.kickTeam = kt;
  const b = g.ball; b.reset(0, 0);
  for (const t of g.teams) {
    for (const p of t.players) {
      const [x, z] = kickoffSpot(t, p, t.idx === kt);
      p.resetTransient(); p.x = x; p.z = z; p.vx = 0; p.vz = 0;
      p.yaw = t.side > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
  }
  const kteam = g.teams[kt];
  const taker = kteam.players[10];
  taker.x = -kteam.side * 0.35; taker.z = 0.25 * kteam.side;
  const am = kteam.players[8];
  am.x = -kteam.side * 1.6; am.z = 5 * kteam.side;
  g.taker = taker;
  g.restart = { type: 'kickoff', team: kteam, taker, t: 0, cpuDelay: rand(1.2, 1.9) };
  for (const t of g.teams) if (t.human) t.cp = t.idx === kt ? taker : t.players[10];
  g.offside = null;
  g.fadeTarget = 0;
}

function kickoffSpot(t, p, kicking) {
  const s = p.slot, side = t.side;
  let x, z = s.z * 24;
  switch (s.line) {
    case -1: x = -HL + 1.2; z = 0; break;
    case 0: x = -30; break;
    case 1: x = -18; break;
    case 2: x = s.role === 'AM' ? -11 : -5; break;
    default: x = -1.5;
  }
  if (s.role === 'RB' || s.role === 'LB') { x = -27; z = s.z * 27; }
  if (!kicking) {
    const d = Math.hypot(x, z);
    if (d < CIRCLE_R + 0.8) { const k = (CIRCLE_R + 0.8) / (d || 1); x *= k; z *= k; if (x > -0.5) x = -CIRCLE_R - 0.8; }
  }
  return [x * side, z * side];
}

// ---------------- per-frame ----------------
export function update(g, dt) {
  g.stateT += dt;
  switch (g.state) {
    case 'kickoff': case 'restart':
      restartWait(g, dt);
      if (g.state === 'restart') g.clock += dt * g.clockRate;
      g.fade = Math.max(0, g.fade - dt / 0.35);
      break;
    case 'play':
      g.clock += dt * g.clockRate;
      if (g.clock >= HALF_END(g) + g.stoppage) endHalf(g);
      break;
    case 'stopped':
      g.clock += dt * g.clockRate;
      if (g.stateT > g.stopDur - 0.35) g.fade = Math.min(1, (g.stateT - (g.stopDur - 0.35)) / 0.35);
      if (g.stateT >= g.stopDur) applyRestart(g);
      break;
    case 'goal':
      g.goalT += dt;
      if (g.goalT > 3.4 && !g.goalDone) {
        g.goalDone = true;
        if (g.useReplay) g.state = 'replaywait';
        else afterGoal(g);
      }
      break;
    case 'halftime':
      if (g.autoContinue && g.stateT > 1) startSecondHalf(g);
      break;
  }
}

export function afterGoal(g) {
  if (g.clock >= HALF_END(g)) { endHalf(g); return; }
  setupKickoff(g, g.concede);
  g.fade = 1;
}

function endHalf(g) {
  g.ev({ type: 'whistle', kind: g.half === 1 ? 'half' : 'full' });
  g.state = g.half === 1 ? 'halftime' : 'fulltime';
  g.stateT = 0; g.fade = 0;
  g.ball.owner = null;
  g.showMsg(g.half === 1 ? 'HALF TIME' : 'FULL TIME', 3);
}

export function startSecondHalf(g) {
  g.half = 2; g.clock = 2700; g.stoppage = rand(40, 200);
  for (const t of g.teams) t.side *= -1;
  setupKickoff(g, 1 - g.firstKick);
  g.fade = 1;
  g.ev({ type: 'whistle', kind: 'short' });
}

// ---------------- stoppages ----------------
export function stopPlay(g, label, restart, whistle = 'short') {
  if (g.state !== 'play') return;
  g.state = 'stopped'; g.stateT = 0;
  g.stopDur = restart.type === 'throwin' ? 1.1 : restart.type === 'goalkick' ? 1.5 : 1.7;
  g.pendingRestart = restart;
  if (label) g.showMsg(label, 1.6);
  if (whistle) g.ev({ type: 'whistle', kind: whistle });
  const b = g.ball;
  if (b.owner) b.owner = null;
  b.intended = null;
  for (const p of g.all) { p.queued = null; if (p.state === 'kick') { p.kick = null; p.setState('move', 0); } }
}

export function checkBall(g) {
  const b = g.ball;
  if (b.held) return;
  const ax = Math.abs(b.x);
  if (b.inGoal && ax > HL + BALL_R) { goalScored(g, b.inGoal); return; }
  if (Math.abs(b.z) > HW + BALL_R) {
    const lt = b.lastTouch;
    const team = lt ? lt.team.opp : g.teams[0];
    stopPlay(g, 'THROW-IN', { type: 'throwin', team, x: clamp(b.x, -HL + 1, HL - 1), z: sgn(b.z) * HW });
    return;
  }
  if (ax > HL + BALL_R && !b.inGoal) {
    const end = sgn(b.x);
    const defTeam = g.teams.find((t) => t.side === -end);
    const lt = b.lastTouch;
    if (lt && lt.team === defTeam) {
      defTeam.opp.stats.corners++;
      stopPlay(g, 'CORNER KICK', { type: 'corner', team: defTeam.opp, x: end * HL, z: sgn(b.z) * HW });
    } else {
      stopPlay(g, 'GOAL KICK', { type: 'goalkick', team: defTeam, x: end * HL, z: sgn(b.z) });
    }
  }
}

function goalScored(g, end) {
  const scoring = g.teams.find((t) => t.side === end);
  scoring.score++;
  const lt = g.ball.lastTouch;
  const og = !!(lt && lt.team !== scoring);
  if (g.lastShot && g.lastShot.team === scoring.idx && g.time - g.lastShot.t < 6 && !g.lastShot.counted) { scoring.stats.onTarget++; g.lastShot.counted = true; }
  const info = { team: scoring.idx, name: lt ? lt.name : '', num: lt ? lt.num : 0, og, clock: g.clock, scorerP: og ? null : lt };
  g.goals.push(info);
  g.lastGoal = info;
  g.state = 'goal'; g.goalT = 0; g.goalDone = false; g.goalTime = g.time;
  g.concede = scoring.opp.idx;
  g.ball.owner = null;
  for (const p of g.all) { p.queued = null; if (p.state === 'kick') { p.kick = null; p.setState('move', 0); } }
  g.ev({ type: 'goal', team: scoring.idx });
  g.showMsg('GOAL!', 3);
}

export function foul(g, off, vic, slide) {
  if (g.state !== 'play') return;
  off.team.stats.fouls++;
  vic.setState('fall', 1.15);
  if (g.ball.owner === vic) g.ball.owner = null;
  const own = off.team;
  const gx = own.ownGoalX();
  const inBox = Math.abs(vic.x - gx) < BOX_D && Math.abs(vic.z) < BOX_HW && sgn(vic.x) === sgn(gx);
  const card = slide && Math.random() < 0.35;
  if (card) g.cards.push({ team: off.team.idx, name: off.name });
  if (inBox) {
    stopPlay(g, card ? 'PENALTY  ·  YELLOW CARD' : 'PENALTY!', { type: 'penalty', team: vic.team, x: 0, z: 0 }, 'long');
  } else {
    stopPlay(g, card ? 'FOUL  ·  YELLOW CARD' : 'FOUL', { type: 'freekick', team: vic.team, x: clamp(vic.x, -HL + 1, HL - 1), z: clamp(vic.z, -HW + 1, HW - 1) }, 'long');
  }
}

export function callOffside(g, p) {
  p.team.stats.offsides++;
  stopPlay(g, 'OFFSIDE', { type: 'freekick', team: p.team.opp, x: clamp(p.x, -HL + 1, HL - 1), z: clamp(p.z, -HW + 1, HW - 1), indirect: true });
}

// ---------------- restarts ----------------
function nearestOutfield(team, x, z, exclude) {
  let best = null, bd = 1e9;
  for (const p of team.players) {
    if (p.isGK || p === exclude || p.state === 'fall') continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function bestBy(list, f) { let b = null, s = -1e9; for (const p of list) { const v = f(p); if (v > s) { s = v; b = p; } } return b; }

function applyRestart(g) {
  const r = g.pendingRestart; g.pendingRestart = null;
  if (g.clock >= HALF_END(g)) { endHalf(g); return; }
  const b = g.ball;
  b.reset(r.x, r.z);
  for (const p of g.all) { p.resetTransient(); if (p.state === 'fall') p.setState('move', 0); }
  g.offside = null;
  const team = r.team, opp = team.opp, side = team.side;
  let taker, dangerous = false;
  switch (r.type) {
    case 'throwin': {
      const tz = sgn(r.z) * (HW + 0.3);
      b.x = clamp(r.x, -HL + 1, HL - 1); b.z = sgn(r.z) * HW;
      taker = nearestOutfield(team, b.x, b.z);
      taker.x = b.x; taker.z = tz; taker.yaw = Math.atan2(0, -sgn(r.z));
      b.held = taker; b.y = 2.1;
      break;
    }
    case 'corner': {
      const cx = sgn(r.x), cz = sgn(r.z);
      b.x = cx * (HL - 0.35); b.z = cz * (HW - 0.35);
      const cands = team.players.filter((p) => !p.isGK && (p.role === 'RW' || p.role === 'LW' || p.role === 'AM' || p.role === 'DM'));
      taker = bestBy(cands, (p) => p.r.pas * 2 - Math.hypot(p.x - b.x, p.z - b.z) * 0.02);
      taker.x = b.x + cx * 0.9; taker.z = b.z + cz * 0.9; taker.yaw = Math.atan2(-cx, -cz);
      setupBox(g, team, taker, cx, cz, 'corner');
      break;
    }
    case 'goalkick': {
      const gx = team.ownGoalX();
      b.x = gx - sgn(gx) * SIX_D; b.z = sgn(r.z || 1) * 4;
      taker = team.gk;
      taker.x = b.x + sgn(gx) * 0.95; taker.z = b.z; taker.yaw = Math.atan2(-sgn(gx), 0);
      for (const o of opp.players) {
        if (Math.abs(o.x - gx) < BOX_D + 1 && Math.abs(o.z) < BOX_HW + 1) o.x = gx - sgn(gx) * (BOX_D + 2 + Math.random() * 4);
      }
      break;
    }
    case 'penalty': {
      const gx = side * HL;
      b.x = gx - side * PEN_D; b.z = 0;
      taker = bestBy(team.players.filter((p) => !p.isGK), (p) => p.r.sho);
      taker.x = b.x - side * 1.0; taker.z = -0.25; taker.yaw = Math.atan2(side, 0);
      const gk = opp.gk; gk.x = gx - side * 0.3; gk.z = 0; gk.yaw = Math.atan2(-side, 0);
      let i = 0;
      for (const p of g.all) {
        if (p === taker || p === gk) continue;
        const k = i++;
        const zz = ((k % 9) - 4) * 3.2;
        p.x = gx - side * (BOX_D + 1.5 + Math.floor(k / 9) * 2.5 + Math.random()); p.z = zz + Math.random();
        p.fixed = { x: p.x, z: p.z };
        p.yaw = Math.atan2(side, 0);
      }
      gk.ai.penDive = null;
      break;
    }
    default: { // freekick
      const gx = side * HL;
      const dGoal = Math.hypot(gx - b.x, b.z);
      dangerous = !r.indirect && dGoal < 33 && b.x * side > HL - 34 && Math.abs(b.z) < 26;
      taker = dangerous ? bestBy(team.players.filter((p) => !p.isGK), (p) => p.r.sho + p.r.pas * 0.5 - Math.hypot(p.x - b.x, p.z - b.z) * 0.005)
        : nearestOutfield(team, b.x, b.z);
      if (b.x * side < -HL + BOX_D && Math.abs(b.z) < BOX_HW && !dangerous) taker = taker || team.gk;
      const ax = dangerous ? gx - b.x : side, az = dangerous ? -b.z : 0;
      const al = Math.hypot(ax, az) || 1;
      taker.x = b.x - ax / al * 0.9; taker.z = b.z - az / al * 0.9; taker.yaw = Math.atan2(ax, az);
      if (dangerous) { buildWall(g, opp, b, gx); setupBox(g, team, taker, sgn(gx), sgn(b.z || 1), 'fk'); }
      break;
    }
  }
  taker.vx = 0; taker.vz = 0;
  pushAway(g, team, b, r.type);
  g.taker = taker;
  g.restart = { type: r.type, team, taker, t: 0, cpuDelay: rand(1.0, 1.9) * (r.type === 'throwin' ? 0.8 : 1), dangerous, aimX: 0, aimZ: 0 };
  g.state = 'restart'; g.stateT = 0;
  if (team.human) team.cp = taker;
  if (opp.human) {
    let best = null, bd = 1e9;
    for (const p of opp.players) { if (p.isGK) continue; const d = Math.hypot(p.x - b.x, p.z - b.z); if (d < bd) { bd = d; best = p; } }
    if (r.type === 'penalty') best = opp.gk;
    opp.cp = best;
  }
}

function pushAway(g, team, b, type) {
  const R = type === 'throwin' ? 2.2 : type === 'goalkick' ? 0 : CIRCLE_R + 0.3;
  if (!R) return;
  for (const o of team.opp.players) {
    if (o.fixed && type !== 'penalty') continue;
    const dx = o.x - b.x, dz = o.z - b.z, d = Math.hypot(dx, dz);
    if (d < R) {
      const k = d > 0.01 ? R / d : 1;
      o.x = b.x + (d > 0.01 ? dx : -team.side) * k; o.z = b.z + (d > 0.01 ? dz : 0.5) * k;
      o.x = clamp(o.x, -HL + 0.5, HL - 0.5); o.z = clamp(o.z, -HW + 0.5, HW - 0.5);
    }
  }
}

function buildWall(g, def, b, gx) {
  const dx = gx - b.x, dz = -b.z, d = Math.hypot(dx, dz) || 1;
  const ux = dx / d, uz = dz / d;
  const cx = b.x + ux * 9.15, cz = b.z + uz * 9.15;
  const n = Math.abs(b.z) < 12 ? 4 : 3;
  const cands = def.players.filter((p) => !p.isGK).sort((a, c) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(c.x - cx, c.z - cz)).slice(0, n);
  // offset the wall toward the near post side
  const shift = sgn(b.z || 0.1) * 0.6;
  cands.forEach((p, i) => {
    const off = (i - (n - 1) / 2) * 0.62 + shift;
    p.x = cx + (-uz) * off; p.z = cz + ux * off;
    p.fixed = { x: p.x, z: p.z, wall: true };
    p.yaw = Math.atan2(-ux, -uz);
  });
}

function setupBox(g, att, taker, cx, cz, kind) {
  const side = att.side, def = att.opp;
  const gx = side * HL;
  const spots = [
    [HL - 4.8, 2.6 * cz * side], [HL - 6.2, -3.2 * cz * side], [HL - 10.5, 0.8], [HL - 7.5, 0.2],
    [HL - 15.5, -5 * cz * side], [HL - 9.5, -7.5 * cz * side],
  ];
  const attackers = att.players.filter((p) => p !== taker && !p.isGK && p.role !== 'LB' && p.role !== 'RB').slice(0, 6);
  attackers.forEach((p, i) => {
    const s = spots[i % spots.length];
    p.x = s[0] * side + (Math.random() - 0.5); p.z = s[1] * side + (Math.random() - 0.5) * 1.5;
    p.fixed = { x: p.x, z: p.z, box: true };
  });
  for (const p of att.players) if (!p.isGK && !attackers.includes(p) && p !== taker) {
    p.x = side * (kind === 'corner' ? 4 : HL - 34); p.z = (p.role === 'LB' ? -1 : 1) * 14 * side; p.fixed = { x: p.x, z: p.z };
  }
  const markers = def.players.filter((p) => !p.isGK && !(p.fixed && p.fixed.wall));
  const used = new Set();
  for (const a of attackers) {
    let best = null, bd = 1e9;
    for (const m of markers) { if (used.has(m)) continue; const d = m.r.def * -5 + Math.hypot(m.x - a.x, m.z - a.z) * 0.02; if (d < bd) { bd = d; best = m; } }
    if (!best) break;
    used.add(best);
    const ddx = gx - a.x, ddz = -a.z, dd = Math.hypot(ddx, ddz) || 1;
    best.x = a.x + ddx / dd * 1.1; best.z = a.z + ddz / dd * 1.1;
    best.fixed = { x: best.x, z: best.z, mark: a };
  }
  for (const m of markers) if (!used.has(m) && !(m.fixed && m.fixed.wall)) {
    m.x = side * (HL - 20) + (Math.random() - 0.5) * 3; m.z = (Math.random() - 0.5) * 20; m.fixed = { x: m.x, z: m.z };
  }
  const gk = def.gk; gk.x = gx - side * 0.6; gk.z = cz * 0.8; gk.yaw = Math.atan2(-side, 0);
}

function restartWait(g, dt) {
  const r = g.restart; if (!r) return;
  r.t += dt;
  const tk = r.taker;
  if (tk.state === 'move') { tk.vx = 0; tk.vz = 0; }
  const b = g.ball;
  if (b.held === tk && !tk.isGK) { b.x = tk.x + tk.fx * 0.05; b.z = tk.z + tk.fz * 0.05; b.y = 2.15; }
  // defenders hold their distance
  if (r.type !== 'kickoff') {
    const R = r.type === 'throwin' ? 2.0 : r.type === 'goalkick' ? 0 : CIRCLE_R;
    if (R) for (const o of r.team.opp.players) {
      if (r.type === 'penalty' && o.isGK) continue;
      const dx = o.x - b.x, dz = o.z - b.z, d = Math.hypot(dx, dz);
      if (d < R && d > 0.01) { o.x = b.x + dx / d * R; o.z = b.z + dz / d * R; }
    }
  } else {
    for (const o of r.team.opp.players) {
      if (o.x * r.team.opp.side > -0.5) o.x = -0.5 * r.team.opp.side;
      const d = Math.hypot(o.x, o.z);
      if (d < CIRCLE_R && d > 0.01) { o.x *= CIRCLE_R / d; o.z *= CIRCLE_R / d; }
    }
  }
  if (r.team.human) return;           // human taker acts via input
  if (r.t > r.cpuDelay && tk.state === 'move' && !tk.kick) cpuRestart(g, r);
}

function cpuRestart(g, r) {
  const tk = r.taker, team = r.team, side = team.side, b = g.ball;
  const k = { power: 0.5, errMul: 1 };
  const pickOpen = (minD, maxD, pool) => {
    let best = null, bs = -1e9;
    for (const t of pool || team.players) {
      if (t === tk || t.isGK) continue;
      const d = Math.hypot(t.x - b.x, t.z - b.z);
      if (d < minD || d > maxD) continue;
      const s = Math.min(8, oppDistTo(team, t.x, t.z)) + (t.x - b.x) * side * 0.06 - d * 0.03;
      if (s > bs) { bs = s; best = t; }
    }
    return best;
  };
  switch (r.type) {
    case 'kickoff': { const t = team.players[5]; Object.assign(k, { type: 'pass', receiver: t, power: 0.3 }); break; }
    case 'throwin': { const t = pickOpen(4, 20) || pickOpen(2, 30); Object.assign(k, { type: 'throwin', receiver: t, power: 0.4 }); break; }
    case 'corner': {
      if (Math.random() < 0.8) {
        const box = team.players.filter((p) => p.fixed && p.fixed.box);
        const t = box[Math.floor(Math.random() * box.length)];
        Object.assign(k, { type: 'cross', receiver: t, power: rand(0.4, 0.75) });
      } else { const t = pickOpen(3, 18) || team.players[8]; Object.assign(k, { type: 'pass', receiver: t, power: 0.3 }); }
      break;
    }
    case 'goalkick': {
      const back = team.players.slice(1, 5);
      const t = pickOpen(8, 30, back);
      if (t && Math.random() < 0.55) Object.assign(k, { type: 'pass', receiver: t, power: 0.45 });
      else { const fw = team.players.slice(7); Object.assign(k, { type: 'gkkick', receiver: fw[Math.floor(Math.random() * fw.length)], power: 0.7 }); }
      break;
    }
    case 'penalty': {
      const aimZ = (Math.random() < 0.5 ? -1 : 1) * rand(1.6, 3.0), aimY = rand(0.3, 1.7);
      Object.assign(k, { type: 'shot', aimZ, aimY, power: rand(0.6, 0.8) });
      break;
    }
    default: {
      if (r.dangerous && Math.random() < 0.65) {
        const aimZ = (b.z > 0 ? -1 : 1) * rand(2.2, 3.1);
        Object.assign(k, { type: 'finesse', aimZ, aimY: rand(1.4, 2.0), power: rand(0.7, 0.85) });
      } else if (r.dangerous) {
        const box = team.players.filter((p) => p.fixed && p.fixed.box);
        Object.assign(k, { type: 'cross', receiver: box[Math.floor(Math.random() * box.length)], power: 0.6 });
      } else {
        const t = pickOpen(6, 30) || pickOpen(3, 40);
        Object.assign(k, { type: 'pass', receiver: t, power: 0.45 });
      }
    }
  }
  if (k.type === 'pass' && !k.receiver) k.receiver = choosePassTarget(g, tk, side, 0, 'ground');
  if (k.receiver) { k.dx = k.receiver.x - tk.x; k.dz = k.receiver.z - tk.z; }
  else if (k.type === 'shot' || k.type === 'finesse') { k.dx = side * HL - tk.x; k.dz = (k.aimZ || 0) - tk.z; }
  else { k.dx = side; k.dz = 0; }
  if (r.type === 'goalkick' && b.held !== tk) { /* placed ball kick */ }
  startKick(g, tk, k);
}

export function restartTaken(g) {
  if (g.state !== 'restart' && g.state !== 'kickoff') return;
  const r = g.restart;
  if (r && r.type === 'penalty') {
    // keeper commits on the kick
    const gk = r.team.opp.gk;
    let dir;
    if (r.team.opp.human && g.input) {
      const s = g.humanStick(r.team.opp);
      dir = Math.abs(s.z) > 0.3 ? sgn(s.z) : 0;
    } else { const u = Math.random(); dir = u < 0.42 ? -1 : u < 0.84 ? 1 : 0; }
    gk.ai.penDive = { dir, h: rand(0.4, 1.4), at: g.time + 0.04 };
  }
  g.state = 'play'; g.stateT = 0;
  for (const p of g.all) p.fixed = null;
  g.restart = null;
}

export { gkDistribute };
