import { Game } from '../src/game.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const inp = { mx: 0, my: 0 }; for (const b of BT) inp[b] = { down: false, pressed: false, released: false };
const g = new Game({ human: 0, minutes: 6, replays: false }); g.input = inp; g.camFwd = { x: 0, z: -1 }; g.state = 'play'; g.restart = null;
const t = g.teams[0]; const p = t.players[10];
p.x = -20; p.z = 0; p.yaw = Math.PI / 2; g.ball.reset(-19.5, 0); g.ball.owner = p; t.cp = p;
for (const q of g.all) if (q !== p && !q.isGK && Math.abs(q.x + 10) < 25 && Math.abs(q.z) < 25) q.z = q.z > 0 ? -30 : 30;
const f = (v) => v.toFixed(2);
for (let i = 0; i < 240; i++) {
  const sec = i / 60;
  inp.mx = sec < 2 ? 1 : sec < 3 ? 0 : -1; inp.my = sec >= 2 && sec < 3 ? 1 : 0;
  const held = { RT: sec < 2 };
  for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; }
  g.update(1 / 60);
  if (i % 6 === 0 || g.ball.owner !== p) console.log(`${f(sec)} p(${f(p.x)},${f(p.z)}) v=${f(Math.hypot(p.vx, p.vz))} ball(${f(g.ball.x)},${f(g.ball.z)}) bv=${f(Math.hypot(g.ball.vx,g.ball.vz))} d=${f(Math.hypot(g.ball.x-p.x,g.ball.z-p.z))} owner=${g.ball.owner ? g.ball.owner.name : '-'} st=${p.state} cp=${t.cp.name}`);
  if (g.ball.owner !== p) break;
}
