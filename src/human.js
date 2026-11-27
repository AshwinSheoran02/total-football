import { HL, HW, BOX_D, BOX_HW } from './constants.js';
import { clamp, sgn } from './util.js';
import { startKick, standTackle, slideTackle, inCrossZone, choosePassTarget } from './actions.js';
import { interceptInfo } from './ai.js';
import { faceToward } from './player.js';

// EA FC style context-sensitive controls.
// Attack:  A pass | Y through | X lob/cross | B shoot | RB+B finesse | LB+B chip | RB+A driven | LB+Y lobbed through | LT close control / shield | RT sprint
// Defend:  A contain (hold) | B tackle | X slide | LB switch | RB teammate press (hold) | Y keeper rush (hold) | LT jockey
// Keeper with the ball in hand: stick walks | A throw | Y throw into space | X/B kick | RB drop to feet

export const powerFromHold = (t) => clamp(0.22 + 0.78 * t / 0.9, 0, 1);

export function stickWorld(g, inp) {
  const f = g.camFwd;
  const rx = -f.z, rz = f.x;
  let sx = rx * inp.mx + f.x * inp.my, sz = rz * inp.mx + f.z * inp.my;
  const m = Math.hypot(sx, sz);
  if (m > 1) { sx /= m; sz /= m; }
  return { x: sx, z: sz, m: Math.min(1, m) };
}

export function updateHuman(g, dt) {
  const inp = g.input;
  if (!inp) return;
  for (const team of g.teams) if (team.human) humanTeam(g, team, inp, dt);
}

// The teammate LB would switch to (also drawn as the "next player" marker)
export function nextSwitch(g, team) {
  const b = g.ball;
  const px = b.x + b.vx * 0.4, pz = b.z + b.vz * 0.4;
  let best = null, bd = 1e9;
  for (const p of team.players) {
    if (p.isGK || p === team.cp || p.state === 'fall') continue;
    const d = Math.hypot(p.x - px, p.z - pz);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

function switchPlayer(g, team) {
  const best = nextSwitch(g, team);
  if (best) { team.cp = best; team.charge = null; g.ev({ type: 'switch' }); }
}

function teamHasBall(g, team) {
  const b = g.ball;
  if (b.owner) return b.owner.team === team;
  if (b.held) return b.held.team === team;
  return null;
}

function humanTeam(g, team, inp, dt) {
  let cp = team.cp;
  if (!cp) return;
  const b = g.ball;
  const s = stickWorld(g, inp);
  const stick = s.m > 0.2;
  team.stick = s;
  const poss = teamHasBall(g, team);
  team.press = inp.RB.down && poss === false;
  team.gkRush = inp.Y.down && poss === false;

  // --- set pieces ---
  if (g.state === 'restart' || g.state === 'kickoff') {
    if (g.restart && g.restart.taker === cp) { takerInput(g, team, cp, inp, s, stick, dt); return; }
    if (cp.isGK && g.restart && g.restart.type === 'penalty') { cp.mx = 0; cp.mz = 0; return; }
    if (g.restart && g.restart.type !== 'kickoff' && !cp.fixed) { cp.mx = s.x; cp.mz = s.z; cp.sprintOn = inp.RT.down; }
    else { cp.mx = 0; cp.mz = 0; }
    if (inp.LB.pressed) switchPlayer(g, team);
    return;
  }
  if (g.state !== 'play') { cp.mx = 0; cp.mz = 0; cp.sprintOn = false; team.charge = null; return; }

  // --- keeper has it in his hands: walk with the stick, throw or kick ---
  if (b.held && b.held.team === team && b.held.isGK) {
    const gk = b.held;
    team.cp = gk; cp = gk;
    gk.mx = s.x; gk.mz = s.z; gk.sprintOn = false;
    if (gk.state !== 'gkhold' || gk.stT < 0.35) return;
    if (inp.RB.pressed && !team.charge) {
      // drop it to his feet and play it out
      b.held = null; b.owner = gk; b.x = gk.x + gk.fx * 0.5; b.z = gk.z + gk.fz * 0.5; b.y = 0.11; b.setVel(0, 0, 0);
      gk.setState('move', 0); gk.touchT = 0.2;
      return;
    }
    chargeButtons(g, team, inp, dt, (btn, power) => {
      const dx = stick ? s.x : team.side, dz = stick ? s.z : 0;
      if (btn === 'A') startKick(g, gk, { type: 'gkthrow', power, dx, dz });
      else if (btn === 'Y') startKick(g, gk, { type: 'gkthrow', power: Math.max(0.6, power), dx, dz, receiver: choosePassTarget(g, gk, dx, dz, 'through') });
      else startKick(g, gk, { type: 'gkkick', power, dx, dz, receiver: choosePassTarget(g, gk, dx, dz, 'lob') });
    });
    return;
  }

  const hasBall = b.owner === cp;
  if (!hasBall && inp.LB.pressed && !team.charge) { switchPlayer(g, team); cp = team.cp; }
  // the keeper is only ours to steer while he has the ball
  if (cp.isGK && !hasBall && !(b.held === cp) && !(b.intended === cp)) { switchPlayer(g, team); cp = team.cp; }

  cp.mx = s.x; cp.mz = s.z; cp.sprintOn = inp.RT.down;
  cp.faceOn = false; cp.jockey = false; cp.shield = false; cp.closeCtl = false; cp.speedCap = 99;

  const dBall = Math.hypot(b.x - cp.x, b.z - cp.z);
  const attackMode = hasBall || poss === true || (poss === null && (dBall < 3.5 || (b.lastTouch && b.lastTouch.team === team)));

  if (hasBall) {
    // LT: close control; with a defender tight it turns into shielding
    if (inp.LT.down) {
      cp.closeCtl = true;
      let nearest = null, nd = 99;
      for (const o of team.opp.players) { const d = Math.hypot(o.x - cp.x, o.z - cp.z); if (d < nd) { nd = d; nearest = o; } }
      if (nearest && nd < 2.6) { cp.shield = true; faceToward(cp, 2 * cp.x - nearest.x, 2 * cp.z - nearest.z); }
      else cp.speedCap = Math.min(cp.speedCap, 4.2);
    }
    if (!stick && dBall > 0.8) { cp.mx = (b.x - cp.x) / dBall * 0.55; cp.mz = (b.z - cp.z) / dBall * 0.55; }
  } else if (!b.owner && !b.held && (b.intended === cp || (poss === null && attackMode && dBall < 14 && (!stick || b.lastTouch && b.lastTouch.team === team)))) {
    // receiving: always run onto the ball; the stick only nudges the line
    const it = interceptInfo(g, cp);
    let dx = it.x - cp.x, dz = it.z - cp.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.25) {
      dx /= d; dz /= d;
      if (stick) { dx = dx * 0.8 + s.x * 0.2; dz = dz * 0.8 + s.z * 0.2; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
      const m = Math.min(1, d / 1.6);
      cp.mx = dx * m; cp.mz = dz * m;
      cp.sprintOn = cp.sprintOn || (it.t > 0.45 && d > 2);
    } else { cp.mx = (b.x - cp.x) / (dBall || 1) * 0.15; cp.mz = (b.z - cp.z) / (dBall || 1) * 0.15; faceToward(cp, b.x, b.z); }
  }

  if (attackMode) {
    chargeButtons(g, team, inp, dt, (btn, power, ch) => {
      let type;
      if (btn === 'A') type = ch.rb ? 'driven' : 'pass';
      else if (btn === 'Y') type = ch.lb ? 'lobthrough' : 'through';
      else if (btn === 'X') type = inCrossZone(cp) && (!stick || s.x * cp.team.side > -0.2) ? 'cross' : 'lob';
      else type = ch.rb ? 'finesse' : ch.lb ? 'chip' : 'shot';
      const p = team.cp;
      const dx = stick ? s.x : p.fx, dz = stick ? s.z : p.fz;
      const k = { type, power, dx, dz, stick, sx: s.x, sz: s.z, human: true };
      if (b.owner === p) startKick(g, p, k);
      else p.queued = { ...k, until: g.time + 1.1 };
    });
  } else {
    team.charge = null;
    const carrier = b.owner || b.held;
    if (inp.A.down && carrier && carrier.team !== team) {
      const gx = team.ownGoalX();
      const ddx = gx - carrier.x, ddz = -carrier.z, dd = Math.hypot(ddx, ddz) || 1;
      const tx = carrier.x + ddx / dd * 1.45 + carrier.vx * 0.2, tz = carrier.z + ddz / dd * 1.45 + carrier.vz * 0.2;
      const d = Math.hypot(tx - cp.x, tz - cp.z);
      if (d > 0.1) { cp.mx = (tx - cp.x) / d * Math.min(1, d / 1.5); cp.mz = (tz - cp.z) / d * Math.min(1, d / 1.5); }
      else { cp.mx = 0; cp.mz = 0; }
      cp.sprintOn = inp.RT.down || d > 5;
      if (Math.hypot(carrier.x - cp.x, carrier.z - cp.z) < 3.5) { faceToward(cp, carrier.x, carrier.z); cp.jockey = d < 1.2; }
    }
    if (inp.LT.down && carrier) { cp.jockey = true; faceToward(cp, carrier.x, carrier.z); }
    if (inp.B.pressed && cp.state === 'move') {
      if (dBall < 2.6) standTackle(g, cp); else standTackle(g, cp, stick ? s.x : cp.fx, stick ? s.z : cp.fz);
    }
    if (inp.X.pressed && cp.state === 'move') slideTackle(g, cp, stick ? s.x : b.x - cp.x, stick ? s.z : b.z - cp.z);
  }
}

// Power bar: hold to charge (a tap is already a usable ball, full in ~0.9 s), release to play.
// Modifiers are read when the button goes down.
function chargeButtons(g, team, inp, dt, fire) {
  const ch = team.charge;
  if (ch) {
    ch.t += dt;
    ch.power = powerFromHold(ch.t);
    if (inp[ch.btn].released || !inp[ch.btn].down) {
      team.charge = null;
      fire(ch.btn, ch.power, ch);
    }
    return;
  }
  for (const btn of ['A', 'B', 'X', 'Y']) {
    if (inp[btn].pressed) { team.charge = { btn, t: 0, power: powerFromHold(0), lb: inp.LB.down, rb: inp.RB.down }; return; }
  }
}

function takerInput(g, team, cp, inp, s, stick, dt) {
  const r = g.restart, b = g.ball, side = team.side;
  cp.mx = 0; cp.mz = 0; cp.sprintOn = false;
  let ax, az;
  const gx = side * HL;
  const toGoalX = gx - b.x, toGoalZ = -b.z, tg = Math.hypot(toGoalX, toGoalZ) || 1;
  if (stick) { ax = s.x; az = s.z; }
  else if (r.type === 'throwin') { ax = side * 0.5; az = -sgn(b.z); }
  else if (r.type === 'corner') { ax = -sgn(b.x) * 0.3; az = -sgn(b.z); }
  else if (r.type === 'penalty' || r.dangerous) { ax = toGoalX / tg; az = toGoalZ / tg; }
  else { ax = side; az = 0; }
  // a throw-in can't go backwards out of play: keep the aim pointing into the pitch
  if (r.type === 'throwin' && az * sgn(b.z) > -0.15) az = -sgn(b.z) * 0.15;
  const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
  r.aimX = ax; r.aimZ = az;
  if (cp.state === 'move' && !cp.kick) cp.yaw = Math.atan2(ax, az);
  if (cp.state !== 'move') return;
  if (r.type === 'kickoff' && r.t < 0.3) return;
  chargeButtons(g, team, inp, dt, (btn, power, ch) => {
    let type;
    const k = { power, dx: ax, dz: az, stick, sx: s.x, sz: s.z, human: true };
    switch (r.type) {
      case 'throwin': type = 'throwin'; if (btn === 'X') k.power = Math.max(0.6, power); k.receiver = choosePassTarget(g, cp, ax, az, btn === 'X' ? 'lob' : 'ground'); break;
      case 'corner': type = btn === 'X' ? 'cross' : btn === 'Y' ? 'through' : btn === 'B' ? 'cross' : 'pass'; break;
      case 'goalkick': type = btn === 'X' || btn === 'B' ? 'gkkick' : btn === 'Y' ? 'lob' : 'pass'; if (type === 'gkkick') k.receiver = choosePassTarget(g, cp, ax, az, 'lob'); break;
      case 'penalty': type = btn === 'B' ? (ch.rb ? 'finesse' : ch.lb ? 'chip' : 'shot') : null; break;
      case 'kickoff': type = btn === 'B' ? null : btn === 'A' ? 'pass' : btn === 'Y' ? 'through' : 'lob'; break;
      default:
        if (btn === 'A') type = ch.rb ? 'driven' : 'pass';
        else if (btn === 'Y') type = ch.lb ? 'lobthrough' : 'through';
        else if (btn === 'X') type = inCrossZone(cp) || r.dangerous ? 'cross' : 'lob';
        else type = ch.rb ? 'finesse' : ch.lb ? 'chip' : 'shot';
    }
    if (!type) return;
    k.type = type;
    startKick(g, cp, k);
  });
}

// Phone: a tap on the pitch plays a lofted ball to that spot (cross in the final third, kick from the keeper's hands,
// set-piece delivery), or switches to the nearest teammate when defending.
export function tapAction(g, wx, wz) {
  const team = g.teams.find((t) => t.human);
  if (!team || !team.cp) return;
  const b = g.ball, cp = team.cp;
  const nearestMate = (x, z, excl) => {
    let best = null, bd = 1e9;
    for (const t of team.players) { if (t === excl || t.isGK) continue; const d = Math.hypot(t.x - x, t.z - z); if (d < bd) { bd = d; best = t; } }
    return { p: best, d: bd };
  };
  const loftTo = (p, type) => {
    const d = Math.hypot(wx - p.x, wz - p.z);
    const m = nearestMate(wx, wz, p);
    const k = { type, power: clamp(d / 42, 0.3, 1), dx: wx - p.x, dz: wz - p.z, target: { x: wx, z: wz }, human: true };
    if (m.p && m.d < 6) { m.p.ai.runTo = { x: wx, z: wz, t: g.time + 3 }; k.receiver = m.p; }
    return k;
  };
  if (g.state === 'restart' || g.state === 'kickoff') {
    const r = g.restart;
    if (!r || r.taker !== cp || cp.state !== 'move') return;
    const type = r.type === 'throwin' ? 'throwin' : r.type === 'goalkick' ? 'gkkick' : r.type === 'corner' ? 'cross' : r.type === 'penalty' ? null : r.type === 'kickoff' ? 'pass' : (r.dangerous ? 'cross' : 'lob');
    if (!type) return;
    const k = loftTo(cp, type);
    if (type === 'pass') { delete k.target; k.receiver = nearestMate(wx, wz, cp).p; }
    startKick(g, cp, k);
    return;
  }
  if (g.state !== 'play') return;
  if (b.held && b.held.team === team && b.held.isGK) { const gk = b.held; if (gk.state === 'gkhold' && gk.stT > 0.35) startKick(g, gk, loftTo(gk, 'gkkick')); return; }
  const ours = b.owner ? b.owner.team === team : (b.lastTouch && b.lastTouch.team === team) || b.intended === cp;
  if (b.owner === cp) {
    const inBox = Math.abs(wz) < BOX_HW && wx * team.side > HL - BOX_D - 2;
    startKick(g, cp, loftTo(cp, inCrossZone(cp) && inBox ? 'cross' : 'lob'));
  } else if (ours && !b.owner) {
    const k = loftTo(cp, 'lob'); k.stick = false;
    cp.queued = { ...k, until: g.time + 1.1 };
  } else {
    const m = nearestMate(wx, wz, null);
    if (m.p && m.p !== cp) { team.cp = m.p; team.charge = null; g.ev({ type: 'switch' }); }
  }
}
