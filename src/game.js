import { HL, HW, BOX_D, BOX_HW, BALL_R, GOAL_HW, DIFF, SHOT_TYPES, PASS_TYPES } from './constants.js';
import { TEAMS, FORMATION } from './data.js';
import { Ball, stepBall, makePred, predictBall } from './ball.js';
import { Player, integrate, updateAnimParams } from './player.js';
import { clamp, rand, sgn, gauss, seg3Dist, lerp, rot2 } from './util.js';
import { executeKick, headBall, nearestOppDist } from './actions.js';
import { updateAI, interceptInfo, gkDistribute } from './ai.js';
import { updateHuman, stickWorld } from './human.js';
import * as match from './match.js';

class Team {
  constructor(game, def, idx, side) {
    this.game = game; this.def = def; this.idx = idx; this.side = side;
    this.players = def.players.map((pd, i) => new Player(this, pd, FORMATION[i], i));
    this.human = false; this.cp = null; this.score = 0; this.charge = null; this.press = false; this.gkRush = false;
    this.stick = { x: 0, z: 0, m: 0 };
    this.stats = { shots: 0, onTarget: 0, possT: 0, passes: 0, passesOk: 0, fouls: 0, corners: 0, offsides: 0 };
  }
  get opp() { return this.game.teams[1 - this.idx]; }
  get gk() { return this.players[0]; }
  ownGoalX() { return -this.side * HL; }
}

function makeOfficial(kind, x, z) {
  return { kind, x, z, vx: 0, vz: 0, yaw: 0, anim: { type: 'idle', t: 0, phase: 0, spd: 0, side: 1, h: 1, touch: 0 }, state: 'move' };
}

export class Game {
  constructor(opts) {
    this.opts = Object.assign({ home: 'bar', away: 'rma', human: 0, minutes: 6, difficulty: 'normal', replays: true }, opts);
    this.ball = new Ball();
    this.teams = [new Team(this, TEAMS[this.opts.home], 0, 1), new Team(this, TEAMS[this.opts.away], 1, -1)];
    this.all = [...this.teams[0].players, ...this.teams[1].players];
    this.officials = [makeOfficial('ref', -8, 10), makeOfficial('line', -20, -HW - 1.4), makeOfficial('line', 20, HW + 1.4)];
    if (this.opts.human >= 0) this.teams[this.opts.human].human = true;
    this.diff = DIFF[this.opts.difficulty] || DIFF.normal;
    this.time = 0; this.clock = 0; this.half = 1; this.state = 'kickoff'; this.stateT = 0;
    this.stoppage = rand(30, 150);
    this.events = []; this.pred = makePred(); this.input = null; this.camFwd = { x: 0, z: -1 };
    this.clockRate = 2700 / (this.opts.minutes * 30);
    this.fade = 0; this.msg = null; this.goals = []; this.cards = []; this.lastGoal = null; this.lastShot = null;
    this.offside = null; this.restart = null; this.pendingRestart = null; this.taker = null;
    this.useReplay = !!this.opts.replays; this.autoContinue = !!this.opts.autoContinue;
    this.shapePoss = -1; this.poss = -1;
    this.firstKick = Math.random() < 0.5 ? 0 : 1;
    match.setupKickoff(this, this.firstKick);
  }

  ev(e) { this.events.push(e); }
  skipGoal() {
    if (this.state === 'goal' || this.state === 'replaywait') { this.goalDone = true; match.afterGoal(this); return true; }
    return false;
  }
  showMsg(text, dur = 1.6) { this.msg = { text, t: this.time, dur }; this.ev({ type: 'msg', text }); }
  diffFor(team) { return team.human ? DIFF.normal : this.diff; }
  humanStick(team) { return this.input ? stickWorld(this, this.input) : { x: 0, z: 0, m: 0 }; }

  possTeam() {
    const b = this.ball;
    if (b.owner) return b.owner.team.idx;
    if (b.held) return b.held.team.idx;
    return -1;
  }

  offsidePos(t) {
    const side = t.team.side, tX = t.x * side;
    if (tX <= 0) return false;
    const xs = t.team.opp.players.map((o) => o.x * side).sort((a, c) => c - a);
    return tX > Math.max(xs[1], this.ball.x * side) + 0.15;
  }

  update(dt) {
    dt = Math.min(dt, 1 / 30);
    this.events.length = 0;
    if (this.state === 'halftime' || this.state === 'fulltime' || this.state === 'replaywait') {
      this.stateT += dt;
      if (this.state === 'halftime' && this.autoContinue && this.stateT > 1) match.startSecondHalf(this);
      if (this.state === 'replaywait' && !this.useReplay) match.afterGoal(this);
      return;
    }
    this.time += dt;
    const p0 = this.possTeam();
    if (p0 >= 0) this.poss = p0;
    const b = this.ball;
    this.shapePoss = p0 >= 0 ? p0 : (b.lastTouch ? b.lastTouch.team.idx : -1);
    predictBall(b, this.pred);
    match.update(this, dt);
    if (this.state === 'halftime' || this.state === 'fulltime' || this.state === 'replaywait') return;

    updateAI(this, dt);
    updateHuman(this, dt);
    for (const p of this.all) this.updatePlayer(p, dt);
    this.separatePlayers();

    if (this.state === 'play') this.ballControl(dt);
    if (b.held) this.positionHeld(b.held);
    stepBall(b, dt, this.events);
    if (Math.abs(b.x) > HL + 7 || Math.abs(b.z) > HW + 6) {
      b.x = clamp(b.x, -HL - 7, HL + 7); b.z = clamp(b.z, -HW - 6, HW + 6); b.vx *= -0.2; b.vz *= -0.2;
    }
    if (this.state === 'play') {
      this.bodyCollisions();
      this.gkSaves();
      this.tackleContacts();
      match.checkBall(this);
      if (b.owner) b.owner.team.stats.possT += dt;
      this.autoSwitch();
    }
    if (this.state === 'kickoff' || this.state === 'restart') {
      if (!b.held && !b.owner && b.speed > 0.5) match.restartTaken(this);
    }
  }

  // ---------------- players ----------------
  updatePlayer(p, dt) {
    p.kickCD = Math.max(0, p.kickCD - dt);
    p.saveCD = Math.max(0, p.saveCD - dt);
    p.stT += dt;
    const b = this.ball;
    switch (p.state) {
      case 'kick': {
        const k = p.kick;
        if (k) {
          const want = Math.atan2(k.dx, k.dz);
          const d = ((want - p.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          p.yaw += clamp(d, -14 * dt, 14 * dt);
          if (!k.done && p.stT >= k.contact) {
            k.done = true;
            const ok = executeKick(this, p, k);
            if (ok && (this.state === 'kickoff' || this.state === 'restart')) match.restartTaken(this);
          }
        }
        if (p.stT >= p.stDur) { p.setState('move', 0); p.kick = null; }
        integrate(this, p, dt);
        break;
      }
      case 'tackle': case 'stumble': case 'header':
        integrate(this, p, dt);
        if (p.stT >= p.stDur) p.setState('move', 0);
        break;
      case 'slide':
        integrate(this, p, dt);
        if (p.stT >= p.stDur) p.setState('move', 0);
        break;
      case 'fall':
        integrate(this, p, dt);
        if (p.stT >= p.stDur) p.setState('move', 0);
        break;
      case 'dive': {
        const dv = p.dive; dv.t += dt;
        if (dv.t < 0.48) { p.vz = dv.dz * dv.speed * (1 - dv.t * 0.5); p.vx *= 0.8; }
        else { p.vx *= 0.85; p.vz *= 0.82; }
        p.x += p.vx * dt; p.z += p.vz * dt;
        if (p.stT >= p.stDur) {
          if (b.held === p) { p.setState('gkhold', 0); p.holdDur = rand(1.0, 1.8); }
          else p.setState('move', 0);
          p.dive = null;
        }
        break;
      }
      case 'gkhold': {
        if (b.held !== p) { p.setState('move', 0); break; }
        const humanCtl = p.team.human && this.input && p.team.cp === p;
        const m = humanCtl ? Math.hypot(p.mx, p.mz) : 0;
        if (m > 0.2) {
          const sp = 3.2;
          p.vx += (p.mx / Math.max(1, m) * sp - p.vx) * Math.min(1, dt * 8);
          p.vz += (p.mz / Math.max(1, m) * sp - p.vz) * Math.min(1, dt * 8);
          p.yaw += clamp(((Math.atan2(p.vx, p.vz) - p.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI, -6 * dt, 6 * dt);
        } else {
          p.vx *= 0.8; p.vz *= 0.8;
          if (!humanCtl) { const want = Math.atan2(p.team.side, 0); p.yaw += clamp(((want - p.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI, -4 * dt, 4 * dt); }
        }
        p.x += p.vx * dt; p.z += p.vz * dt;
        const gx = p.team.ownGoalX(), sd = sgn(gx);
        p.x = sd > 0 ? clamp(p.x, HL - BOX_D + 0.4, HL - 0.3) : clamp(p.x, -HL + 0.3, -HL + BOX_D - 0.4);
        p.z = clamp(p.z, -BOX_HW + 0.4, BOX_HW - 0.4);
        if ((!humanCtl && p.stT > p.holdDur) || (p.team.human && this.input && p.stT > 7)) {
          if (this.state === 'play') gkDistribute(this, p);
        }
        break;
      }
      case 'celebrate':
        integrate(this, p, dt);
        if (this.state !== 'goal') p.setState('move', 0);
        break;
      default:
        integrate(this, p, dt);
    }
    updateAnimParams(this, p, dt);
  }

  positionHeld(p) {
    const b = this.ball;
    if (p.isGK) { b.x = p.x + p.fx * 0.32; b.z = p.z + p.fz * 0.32; b.y = p.state === 'dive' ? Math.max(0.3, (p.dive ? p.dive.h : 1)) : 1.05; }
    else { b.x = p.x + p.fx * 0.05; b.z = p.z + p.fz * 0.05; b.y = 2.15; }
    b.vx = 0; b.vy = 0; b.vz = 0;
  }

  separatePlayers() {
    const A = this.all;
    for (let i = 0; i < A.length; i++) {
      const a = A[i];
      for (let j = i + 1; j < A.length; j++) {
        const c = A[j];
        const dx = c.x - a.x, dz = c.z - a.z, d2 = dx * dx + dz * dz;
        const R = 0.62;
        if (d2 > R * R || d2 < 1e-8) continue;
        if (a.state === 'slide' || c.state === 'slide' || a.state === 'fall' || c.state === 'fall' || a.state === 'dive' || c.state === 'dive') continue;
        const d = Math.sqrt(d2), ov = R - d, nx = dx / d, nz = dz / d;
        const wa = clamp(0.5 + (c.r.phy - a.r.phy) * 0.25, 0.2, 0.8);
        a.x -= nx * ov * wa; a.z -= nz * ov * wa; c.x += nx * ov * (1 - wa); c.z += nz * ov * (1 - wa);
        const rv = (c.vx - a.vx) * nx + (c.vz - a.vz) * nz;
        if (rv < 0) { const imp = rv * 0.5; a.vx += nx * imp; a.vz += nz * imp; c.vx -= nx * imp; c.vz -= nz * imp; }
      }
    }
  }

  // ---------------- ball control ----------------
  ballControl(dt) {
    const b = this.ball;
    if (b.held) return;
    if (b.owner) {
      const o = b.owner;
      if (o.state === 'kick' && o.kick && !o.kick.done) this.windupHold(o, dt);
      else if (o.state === 'move' || o.state === 'kick') this.dribble(o, dt);
      else b.owner = null;
    }
    let best = null, bestD = 1e9;
    for (const p of this.all) {
      if (p === b.owner || p.kickCD > 0) continue;
      if (p.state !== 'move' && p.state !== 'stumble') continue;
      const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz);
      const reach = p.reach() + (b.intended === p ? 0.2 : 0);
      if (d > reach + 0.4) continue;
      if (b.owner) {
        if (b.owner.team === p.team) continue;
        const o = b.owner;
        const od = Math.hypot(b.x - o.x, b.z - o.z);
        if (d < 0.62 && d < od + 0.1 && b.y < 0.6) {
          let rate = 0.35 + p.r.def * 1.5 - o.r.dri * 0.9;
          const behind = (o.fx * (p.x - o.x) + o.fz * (p.z - o.z)) < -0.2;
          if (o.shield || behind) rate *= 0.25 + (1 - o.r.phy) * 0.2;
          if (o.closeCtl) rate *= 0.6;
          if (od > 0.8) rate *= 1.8;
          if (!p.team.human) rate *= this.diffFor(p.team).steal;
          if (Math.random() < Math.max(0.08, rate) * dt) this.poke(p, o);
        }
        continue;
      }
      if (d > reach) continue;
      if (b.vy > 2.5 && b.y > 0.35 && b.lastTouch && Math.hypot(b.x - b.lastTouch.x, b.z - b.lastTouch.z) < 4) continue;
      if (p.isGK && this.inOwnBox(p, b.x, b.z) && b.y < 2.6) { if (d < bestD) { bestD = d; best = p; } continue; }
      if (b.y > 2.3) continue;
      if (d < bestD) { bestD = d; best = p; }
    }
    if (!b.owner && best) this.tryControl(best);
  }

  inOwnBox(p, x, z) {
    const gx = p.team.ownGoalX();
    return Math.abs(x - gx) < BOX_D && Math.abs(z) < BOX_HW && sgn(x) === sgn(gx);
  }

  poke(p, o) {
    const b = this.ball;
    let dx = b.x - o.x + p.fx * 0.6, dz = b.z - o.z + p.fz * 0.6;
    const d = Math.hypot(dx, dz) || 1;
    const s = rand(2.2, 4.5);
    b.owner = null;
    b.setVel(dx / d * s + p.vx * 0.3, 0, dz / d * s + p.vz * 0.3);
    b.lastTouch = p; b.intended = null;
    o.kickCD = 0.3; o.touchT = 0.3;
    p.anim.touch = 1;
    this.onTouch(p);
    this.ev({ type: 'tackle' });
  }

  tryControl(p) {
    const b = this.ball;
    // queued first-time action
    if (p.queued && p.queued.until > this.time && p.team.cp === p) {
      const q = p.queued; p.queued = null;
      if (b.y > 1.35 && b.y < 2.5) {
        const mode = SHOT_TYPES.has(q.type) ? 'shot' : 'pass';
        headBall(this, p, mode, q);
        this.onTouch(p, true);
        return;
      }
      if (b.y <= 1.35) {
        this.onTouch(p, true);
        if (this.state !== 'play') return;
        const k = { ...q, instant: true, firstTime: true };
        k.dx = q.stick ? q.sx : p.fx; k.dz = q.stick ? q.sz : p.fz;
        p.kick = k; k.done = true;
        const ok = executeKick(this, p, k);
        if (ok) { p.setState('kick', 0.3); p.anim.kind = SHOT_TYPES.has(k.type) ? 'shot' : 'pass'; p.stT = 0.1; p.kick = k; }
        return;
      }
    }
    const rvx = b.vx - p.vx, rvz = b.vz - p.vz;
    const rs = Math.hypot(rvx, rvz, b.vy * 0.5);
    // goalkeeper hands
    if (p.isGK && this.inOwnBox(p, b.x, b.z) && b.y < 2.6) {
      const lastOwn = b.lastTouch && b.lastTouch.team === p.team && b.lastTouch !== p && PASS_TYPES.has(b.lastKickType || '') && b.y < 0.5;
      if (!lastOwn) {
        if (rs < 22 || Math.random() < p.r.gk * 0.6) { this.gkCatch(p); return; }
        this.gkParry(p); return;
      }
    }
    // headers
    if (b.y > 1.4) {
      if (b.y > 2.45) return;
      const side = p.team.side, pX = p.x * side;
      const ownHalf = pX < -12;
      const inAttBox = pX > HL - BOX_D - 2 && Math.abs(p.z) < BOX_HW;
      const ai = !(p.team.human && p.team.cp === p);
      if (ai && inAttBox && Math.random() < 0.85) { headBall(this, p, 'shot'); this.onTouch(p, true); return; }
      if (ai && ownHalf) {
        // only hoof it when under pressure or in the danger zone; otherwise nod it to a teammate or bring it down
        const press = nearestOppDist(this, p), ownBox = this.inOwnBox(p, p.x, p.z);
        if (ownBox || press < 2.2) { headBall(this, p, 'clear'); this.onTouch(p, true); return; }
        if (press < 4.5 || rs > 14) { headBall(this, p, 'pass'); this.onTouch(p, true); return; }
      }
      if (rs > 15) { headBall(this, p, ai ? 'pass' : 'clear'); this.onTouch(p, true); return; }
      // chest / head down
    }
    if (rs > 20 && b.y < 2) { this.deflect(p, b); return; }
    const skill = 0.45 + p.r.dri * 0.55;
    const diff = rs / (9 + 15 * skill) * (b.intended === p || p.ai.wasIntended ? 0.72 : 1);
    if (Math.random() < Math.max(0, diff - 0.55) * 0.7) { this.deflect(p, b); return; }
    b.owner = p; b.intended = null;
    p.touchT = 0.1; p.ltdx = p.fx; p.ltdz = p.fz;
    const fx = p.fx, fz = p.fz;
    b.vx = p.vx * 1.02 + fx * 0.8; b.vz = p.vz * 1.02 + fz * 0.8;
    if (b.y > 0.3) b.vy = Math.min(b.vy, 0) * 0.3;
    b.side = 0; b.top = 0;
    b.lastTouch = p;
    p.ai.hold = 0; p.ai.decT = rand(0.12, 0.25) * this.diffFor(p.team).react; p.ai.minHold = rand(0.3, 0.9); p.ai.runTo = null; p.ai.run = null;
    p.anim.touch = 1;
    this.onTouch(p);
    this.ev({ type: 'touch' });
  }

  deflect(p, b) {
    const sp = Math.hypot(b.vx - p.vx, b.vz - p.vz);
    const a = rand(-1.3, 1.3);
    let [dx, dz] = rot2(b.vx - p.vx, b.vz - p.vz, a);
    const k = 0.3;
    b.vx = p.vx + dx * k; b.vz = p.vz + dz * k; b.vy = Math.abs(b.vy) * 0.3 + rand(0, 1.5);
    b.owner = null; b.lastTouch = p; b.intended = null;
    p.kickCD = 0.25;
    this.onTouch(p, true);
    this.ev({ type: 'touch', v: sp });
  }

  windupHold(o, dt) {
    const b = this.ball;
    const fx = o.x + o.fx * 0.45, fz = o.z + o.fz * 0.45;
    if (b.y > 0.5) return;
    const k = 1 - Math.exp(-14 * dt);
    b.vx += (o.vx + (fx - b.x) * 6 - b.vx) * k;
    b.vz += (o.vz + (fz - b.z) * 6 - b.vz) * k;
  }

  dribble(p, dt) {
    const b = this.ball;
    const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz);
    if (d > 2.3 || b.y > 1.1) { b.owner = null; return; }
    p.touchT -= dt;
    const sp = Math.hypot(p.vx, p.vz);
    let fx, fz;
    const im = Math.hypot(p.mx, p.mz);
    if (im > 0.2) { fx = p.mx / im; fz = p.mz / im; }
    else if (sp > 0.6) { fx = p.vx / sp; fz = p.vz / sp; }
    else { fx = p.fx; fz = p.fz; }
    if (p.shield) { fx = p.fx; fz = p.fz; }
    const sprint = p.sprintOn && sp > 5;
    const lead = 0.44 + sp * 0.055 + (sprint ? 0.32 : 0);
    const turn = 1 - (fx * p.ltdx + fz * p.ltdz);
    const ready = p.touchT <= 0 || (turn > 0.3 && p.touchT < p.touchInt * 0.65);
    if (ready && d < Math.max(1.1, lead + 0.38) && b.y < 0.55) {
      const sharp = turn > 0.6;
      const interval = sharp ? 0.2 : sprint ? 0.42 : clamp(0.2 + sp * 0.026, 0.2, 0.34);
      // where the player will actually be: his velocity bends toward the new direction at his acceleration
      const top = im > 0.2 ? (p.sprintOn ? p.maxSprint : p.maxJog) * Math.min(1, im) * 0.92 : 0;
      const dvx = fx * top - p.vx, dvz = fz * top - p.vz, dv = Math.hypot(dvx, dvz);
      const maxDv = (sharp ? 11 : p.acc) * interval;
      const k = dv > maxDv ? maxDv / dv : 1;
      const fvx = p.vx + dvx * k, fvz = p.vz + dvz * k;
      const leadK = sharp ? 0.55 : 1;
      const tx = p.x + (p.vx + fvx) * 0.5 * interval + fx * lead * leadK;
      const tz = p.z + (p.vz + fvz) * 0.5 * interval + fz * lead * leadK;
      let bvx = (tx - b.x) / interval, bvz = (tz - b.z) / interval;
      const bs = Math.hypot(bvx, bvz);
      const comp = 1 + (0.8 * interval * 0.5) / (bs + 0.2);
      bvx *= comp; bvz *= comp;
      const err = (1 - p.r.dri) * 0.1 * (sp / 9) * gauss() + (sharp ? gauss() * 0.03 : 0);
      [bvx, bvz] = rot2(bvx, bvz, err);
      const m = Math.hypot(bvx, bvz);
      if (m > 13) { bvx *= 13 / m; bvz *= 13 / m; }
      b.vx = bvx; b.vz = bvz; b.vy = 0; b.side = 0; b.top = 0;
      b.lastTouch = p;
      p.touchT = interval; p.touchInt = interval; p.ltdx = fx; p.ltdz = fz;
      p.anim.touch = 1;
    }
    // ball should not slip under the body
    if (d < 0.28) { b.x = p.x + (d > 0.01 ? dx / d : fx) * 0.28; b.z = p.z + (d > 0.01 ? dz / d : fz) * 0.28; }
  }

  gkCatch(p) {
    const b = this.ball;
    b.owner = null; b.held = p; b.intended = null; b.lastTouch = p;
    b.setVel(0, 0, 0);
    p.queued = null;
    if (p.state !== 'dive') { p.setState('gkhold', 0); p.holdDur = rand(1.0, 2.0); }
    this.onTouch(p);
    this.ev({ type: 'catch' });
  }

  gkParry(p) {
    const b = this.ball, side = p.team.side;
    const s = b.speed;
    const dz = p.dive ? p.dive.dz : sgn(b.z - p.z || rand(-1, 1));
    b.owner = null; b.held = null; b.intended = null;
    b.setVel(side * rand(2, 5) + b.vx * -0.12, rand(1, 4), dz * rand(2, 6) + b.vz * 0.2);
    b.lastTouch = p;
    p.saveCD = 0.4; p.kickCD = 0.4;
    this.onTouch(p, true);
    this.ev({ type: 'save', v: s });
  }

  gkSaves() {
    const b = this.ball;
    if (b.owner || b.held) return;
    if (b.speed < 6) return;
    for (const t of this.teams) {
      const gk = t.gk;
      if (gk.saveCD > 0) continue;
      const toward = -b.vx * t.side;
      if (toward < 2) continue;
      let ax, ay, az, bx, by, bz, rad;
      if (gk.state === 'dive') {
        const dv = gk.dive;
        if (dv.t > 0.95) continue;
        const prog = clamp(dv.t / 0.42, 0, 1);
        const h = lerp(1.0, dv.h, prog);
        ax = gk.x; ay = Math.max(0.2, h * 0.8 - 0.1); az = gk.z - dv.dz * 0.65;
        bx = gk.x; by = h + 0.12; bz = gk.z + dv.dz * (0.3 + 0.72 * prog);
        rad = 0.2 + gk.r.gk * 0.06;
      } else if (gk.state === 'move' || gk.state === 'gkhold') {
        ax = gk.x; ay = 0.05; az = gk.z; bx = gk.x; by = gk.saving ? 2.3 : 2.0; bz = gk.z;
        rad = gk.saving ? 0.5 : 0.36;
      } else continue;
      const ex = bx - ax, ey = by - ay, ez = bz - az, L2 = ex * ex + ey * ey + ez * ez;
      let tt = L2 > 1e-9 ? ((b.x - ax) * ex + (b.y - ay) * ey + (b.z - az) * ez) / L2 : 0;
      tt = clamp(tt, 0, 1);
      const d = Math.hypot(b.x - (ax + ex * tt), b.y - (ay + ey * tt), b.z - (az + ez * tt));
      if (d < rad + BALL_R) {
        const s = b.speed;
        const lastOpp = b.lastTouch && b.lastTouch.team !== t;
        const diving = gk.state === 'dive';
        // fingertips: the further along the arms and the harder the shot, the likelier it beats him
        const tipP = diving ? clamp((tt - 0.66) * 2.4, 0, 0.75) * clamp((s - 11) / 13, 0.25, 1) : 0;
        if (diving && Math.random() < tipP) {
          b.vx *= 0.9; b.vz += gk.dive.dz * rand(0.5, 1.5); b.vy += rand(-0.5, 0.8); gk.saveCD = 0.5;
          this.ev({ type: 'touch' });
          continue;
        }
        if (lastOpp && this.lastShot && this.lastShot.team === t.opp.idx && !this.lastShot.counted) { t.opp.stats.onTarget++; this.lastShot.counted = true; }
        const catchP = clamp((diving ? 0.78 - tt * 0.35 : 1.15) - s / 32 + gk.r.gk * 0.25, 0.05, 0.9);
        if (Math.random() < catchP) this.gkCatch(gk);
        else this.gkParry(gk);
        this.ev({ type: 'save', v: s });
        gk.saveCD = 0.4;
      }
    }
  }

  bodyCollisions() {
    const b = this.ball;
    if (b.owner || b.held || b.y > 2.0) return;
    for (const p of this.all) {
      if (p.kickCD > 0 || p.state === 'dive') continue;
      if (p.isGK && (p.state === 'move' || p.state === 'gkhold')) continue;
      const low = p.state === 'slide' || p.state === 'fall';
      if (low && b.y > 0.5) continue;
      const r = low ? 0.45 : 0.27;
      const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz), rr = r + BALL_R;
      if (d < rr && d > 1e-4) {
        const nx = dx / d, nz = dz / d;
        const rvx = b.vx - p.vx, rvz = b.vz - p.vz, vn = rvx * nx + rvz * nz;
        if (vn < -0.5) {
          b.vx -= 1.35 * vn * nx; b.vz -= 1.35 * vn * nz;
          b.vx = b.vx * 0.72 + p.vx * 0.2; b.vz = b.vz * 0.72 + p.vz * 0.2;
          b.vy = Math.abs(b.vy) * 0.4 + (b.y > 0.4 ? 0.5 : 0);
          b.lastTouch = p; b.intended = null;
          p.kickCD = 0.12;
          this.onTouch(p, true);
          this.ev({ type: 'block', v: -vn });
        }
        b.x = p.x + nx * rr; b.z = p.z + nz * rr;
      }
    }
  }

  tackleContacts() {
    const b = this.ball;
    for (const p of this.all) {
      const k = p.tk;
      if (!k || k.done) continue;
      if (p.state === 'tackle') {
        if (p.stT < 0.07) continue;
        if (p.stT > 0.34) { k.done = true; continue; }
        const fx = p.x + k.dx * 0.8, fz = p.z + k.dz * 0.8;
        const db = Math.hypot(b.x - fx, b.z - fz);
        const o = b.owner;
        if (db < 0.62 + p.r.def * 0.22 && b.y < 0.7 && !b.held) {
          k.done = true;
          if (o && o.team !== p.team) {
            const behind = (o.fx * (p.x - o.x) + o.fz * (p.z - o.z)) < -0.3;
            const ps = clamp(0.5 + (p.r.def - o.r.dri) * 0.7 + (o.shield ? -0.22 : 0) + (behind ? -0.15 : 0), 0.12, 0.92);
            if (Math.random() < ps) { this.poke(p, o); o.setState('stumble', 0.35); }
            else if (behind && Math.random() < 0.45) match.foul(this, p, o, false);
          } else if (!o) {
            const s = rand(2.5, 5);
            b.setVel(k.dx * s, 0, k.dz * s); b.lastTouch = p; b.intended = null;
            this.onTouch(p, true);
            this.ev({ type: 'tackle' });
          }
        } else if (o && o.team !== p.team && p.stT > 0.14) {
          if (Math.hypot(o.x - fx, o.z - fz) < 0.42) { k.done = true; if (Math.random() < 0.5) match.foul(this, p, o, false); }
        }
      } else if (p.state === 'slide') {
        if (p.stT < 0.05) continue;
        if (p.stT > 0.68) { k.done = true; continue; }
        const fx = p.x + k.dx * 0.95, fz = p.z + k.dz * 0.95;
        if (!k.ballFirst && !b.held && b.y < 0.5 && Math.hypot(b.x - fx, b.z - fz) < 0.7) {
          k.ballFirst = true;
          const s = rand(4.5, 8);
          const lat = rand(-0.5, 0.5);
          b.owner = null; b.intended = null;
          b.setVel((k.dx + -k.dz * lat) * s, rand(0, 1.2), (k.dz + k.dx * lat) * s);
          b.lastTouch = p;
          this.onTouch(p, true);
          this.ev({ type: 'tackle' });
        }
        for (const o of p.team.opp.players) {
          if (k.hit.has(o) || o.state === 'fall' || o.state === 'dive') continue;
          if (Math.hypot(o.x - fx, o.z - fz) < 0.62 || Math.hypot(o.x - p.x, o.z - p.z) < 0.5) {
            k.hit.add(o);
            if (!k.ballFirst) {
              if (b.owner === o || Math.hypot(b.x - o.x, b.z - o.z) < 2.5) { match.foul(this, p, o, true); k.done = true; return; }
            } else if (Math.random() < 0.5) o.setState('fall', 0.9);
          }
        }
      }
    }
  }

  // ---------------- events / rules hooks ----------------
  onKick(p, k, receiver) {
    const team = p.team;
    const b = this.ball;
    b.lastKickType = k.type;
    const restartType = (this.state === 'restart' || this.state === 'kickoff') && this.restart ? this.restart.type : null;
    if (SHOT_TYPES.has(k.type) || k.type === 'headshot') {
      team.stats.shots++;
      this.lastShot = { team: team.idx, t: this.time, counted: false };
      this.ev({ type: 'shot', team: team.idx });
    } else if (PASS_TYPES.has(k.type) && k.type !== 'clear') {
      team.stats.passes++;
      this.pendingPass = { team, t: this.time };
    }
    // offside snapshot (not from throw-ins, corners, goal kicks)
    this.offside = null;
    if (restartType !== 'throwin' && restartType !== 'corner' && restartType !== 'goalkick') {
      const side = team.side, bX = b.x * side;
      const xs = team.opp.players.map((o) => o.x * side).sort((a, c) => c - a);
      const line = Math.max(xs[1], bX);
      const set = new Set();
      for (const t of team.players) if (t !== p && t.x * side > 0 && t.x * side > line + 0.15) set.add(t);
      if (set.size) this.offside = { team, set };
    }
    if (receiver) { receiver.ai.from = p; receiver.ai.fromT = this.time; }
    // control follows the pass (FC behaviour)
    if (team.human && receiver && !receiver.isGK) { team.cp = receiver; team.charge = null; }
    if (team.human && !receiver && p.isGK) {
      let best = null, bd = 1e9;
      for (const t of team.players) { if (t.isGK) continue; const d = Math.hypot(t.x - p.x, t.z - p.z); if (d < bd) { bd = d; best = t; } }
      team.cp = best;
    }
    if (team.opp.human) team.opp.switchAt = this.time + 0.12;
  }

  onTouch(p, deflection = false) {
    const b = this.ball;
    if (this.offside) {
      if (p.team === this.offside.team) {
        if (this.offside.set.has(p) && this.state === 'play') { this.offside = null; match.callOffside(this, p); return; }
        this.offside = null;
      } else this.offside = null;
    }
    if (this.pendingPass) {
      if (p.team === this.pendingPass.team && !deflection) this.pendingPass.team.stats.passesOk++;
      this.pendingPass = null;
    }
    if (!deflection && p.team.human && p.team.cp !== p) { p.team.cp = p; p.team.charge = null; }
    if (deflection && p.team.opp.human) p.team.opp.switchAt = this.time + 0.1;
    if (deflection && p.team.human) p.team.switchAt = this.time + 0.1;
  }

  autoSwitch() {
    for (const team of this.teams) {
      if (!team.human || !team.switchAt || this.time < team.switchAt) continue;
      team.switchAt = 0;
      const b = this.ball;
      if (b.owner && b.owner.team === team) continue;
      if (team.charge) continue;
      let best = null, bt = 1e9;
      for (const p of team.players) { if (p.isGK) continue; const it = interceptInfo(this, p); p.ai.it = it; if (it.t < bt) { bt = it.t; best = p; } }
      const cp = team.cp;
      const ct = cp && !cp.isGK ? interceptInfo(this, cp).t : 99;
      if (best && best !== cp && ct > bt + 0.55) { team.cp = best; this.ev({ type: 'switch' }); }
    }
  }
}
