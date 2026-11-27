import { Game } from '../src/game.js';
import { HL } from '../src/constants.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const f = (v) => v.toFixed(2);
for (let k = 0; k < 10; k++) {
  const inp = { mx: 0, my: 0 }; for (const b of BT) inp[b] = { down: false, pressed: false, released: false };
  const g = new Game({ human: 0, minutes: 6, replays: false }); g.input = inp; g.camFwd = { x: 0, z: -1 }; g.state = 'play'; g.restart = null;
  const t = g.teams[0]; const p = t.players[10];
  const z0 = (k % 2 ? 1 : -1) * 9; p.x = HL - 19; p.z = z0; p.yaw = Math.PI / 2; g.ball.reset(p.x + 0.5, z0); g.ball.owner = p; t.cp = p;
  for (const q of g.all) if (q !== p && !q.isGK && Math.hypot(q.x - (HL - 8), q.z) < 14) q.z = q.z > 0 ? -30 : 30;
  const gk = g.teams[1].gk; const aim = k % 2 ? 1 : -1; let info = '';
  const oc = g.gkCatch.bind(g), op = g.gkParry.bind(g);
  g.gkCatch = (q) => { info = `CATCH ball(${f(g.ball.x)},${f(g.ball.y)},${f(g.ball.z)}) gk(${f(q.x)},${f(q.z)}) st=${q.state} v=${f(g.ball.speed)}`; oc(q); };
  g.gkParry = (q) => { info = `PARRY ball(${f(g.ball.x)},${f(g.ball.y)},${f(g.ball.z)}) gk(${f(q.x)},${f(q.z)}) st=${q.state} v=${f(g.ball.speed)}`; op(q); };
  let kickInfo = '';
  for (let i = 0; i < 200; i++) {
    const sec = i / 60; inp.mx = 0; inp.my = sec < 0.55 ? (z0 > 0 ? 1 : -1) * 0.9 : 0;
    const held = { B: sec < 0.6, RB: sec < 0.6 };
    for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; }
    g.update(1 / 60);
    if (!kickInfo && g.ball.speed > 10) kickInfo = `kick v=(${f(g.ball.vx)},${f(g.ball.vy)},${f(g.ball.vz)}) from z=${f(g.ball.z)} pred goal z=${f(g.pred.s[g.pred.n-1].z)}`;
    if (info || g.state !== 'play') break;
  }
  console.log(`z0=${z0} aim=${aim} | ${kickInfo} | ${info} | ${g.state}`);
}
