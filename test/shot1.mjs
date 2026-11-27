import { Game } from '../src/game.js';
import { HL } from '../src/constants.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const inp = { mx: 0, my: 0 }; for (const b of BT) inp[b] = { down: false, pressed: false, released: false };
const g = new Game({ human: 0, minutes: 6, replays: false }); g.input = inp; g.camFwd = { x: 0, z: -1 }; g.state = 'play'; g.restart = null;
const t = g.teams[0]; const p = t.players[10];
p.x = HL - 17; p.z = 4; p.yaw = Math.PI / 2; g.ball.reset(p.x + 0.5, 4); g.ball.owner = p; t.cp = p;
for (const q of g.all) if (q !== p && !q.isGK && Math.hypot(q.x - (HL - 8), q.z) < 16) q.z = q.z > 0 ? -30 : 30;
const gk = g.teams[1].gk; const f = (v) => v.toFixed(2);
for (let i = 0; i < 200; i++) {
  const sec = i / 60; inp.mx = 0; inp.my = sec < 0.6 ? -1 : 0; inp.mx = sec<0.6?0.3:0;
  const held = { B: sec < 0.55 };
  for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; }
  g.update(1 / 60);
  if (sec > 0.55 && i % 3 === 0) console.log(`${f(sec)} ball(${f(g.ball.x)},${f(g.ball.y)},${f(g.ball.z)}) v=${f(g.ball.speed)} side=${f(g.ball.side)} gk(${f(gk.x)},${f(gk.z)}) st=${gk.state} react=${gk.ai.react ? 'y' : 'n'} saving=${gk.saving} state=${g.state}`);
  if (g.state !== 'play') break;
}
