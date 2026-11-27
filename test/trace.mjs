import { Game } from '../src/game.js';
const g = new Game({ human: -1, minutes: 6, replays: false, autoContinue: true });
let pend = null, shown = 0;
const origKick = g.onKick.bind(g), origTouch = g.onTouch.bind(g);
const f = (v) => v.toFixed(1);
g.onKick = (p, k, r) => { pend = { k: k.type, p, r, t: g.time, x: p.x, z: p.z, rx: r ? r.x : 0, rz: r ? r.z : 0, bv: 0, st: g.state }; origKick(p, k, r); pend.bv = Math.hypot(g.ball.vx, g.ball.vz); pend.vy = g.ball.vy; pend.tx = k.target ? k.target.x : null; };
g.onTouch = (p, def) => {
  if (pend && p !== pend.p && shown < 40 && (pend.k === "pass" || pend.k === "lob") && p.team !== pend.p.team) {
    shown++;
    const who = p === pend.r ? 'RECV' : p.team === pend.p.team ? 'mate' : 'OPP';
    console.log(`${pend.st} ${pend.k} ${pend.p.name}(${f(pend.x)},${f(pend.z)}) -> ${pend.r ? pend.r.name : '-'}(${f(pend.rx)},${f(pend.rz)}) v0=${f(pend.bv)} vy=${f(pend.vy)} | touched by ${who} ${p.name} at (${f(g.ball.x)},${f(g.ball.z)}) after ${f(g.time - pend.t)}s ballv=${f(Math.hypot(g.ball.vx,g.ball.vz))} ${def ? 'DEFL' : ''}`);
  }
  pend = null; origTouch(p, def);
};
const origStop = g.showMsg.bind(g);
g.showMsg = (t, d) => { if (pend && shown < 25) { shown++; console.log(`${pend.k} ${pend.p.name}(${f(pend.x)},${f(pend.z)}) -> ${pend.r ? pend.r.name : '-'} v0=${f(pend.bv)} vy=${f(pend.vy)} ==> ${t} ball (${f(g.ball.x)},${f(g.ball.z)})`); pend = null; } origStop(t, d); };
let frames = 0;
while (frames < 60 * 120) { g.update(1 / 60); frames++; }
