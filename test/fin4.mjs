import { Game } from '../src/game.js';
import { HL } from '../src/constants.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const res = { goal: 0, save: 0, wide: 0, high: 0, other: 0 };
for (let k = 0; k < 60; k++) {
  const inp = { mx: 0, my: 0 }; for (const b of BT) inp[b] = { down: false, pressed: false, released: false };
  const g = new Game({ human: 0, minutes: 6, replays: false }); g.input = inp; g.camFwd = { x: 0, z: -1 }; g.state = 'play'; g.restart = null;
  const t = g.teams[0]; const p = t.players[10];
  const z0 = (k % 2 ? 1 : -1) * 9; p.x = HL - 19; p.z = z0; p.yaw = Math.PI / 2; g.ball.reset(p.x + 0.5, z0); g.ball.owner = p; t.cp = p;
  for (const q of g.all) if (q !== p && !q.isGK && Math.hypot(q.x - (HL - 8), q.z) < 14) q.z = q.z > 0 ? -30 : 30;
  const aim = k % 2 ? 1 : -1; let cross = null, gkt = false;
  for (let i = 0; i < 200; i++) {
    const sec = i / 60; inp.mx = 0; inp.my = sec < 0.55 ? (z0 > 0 ? 1 : -1) * 0.9 : 0;
    const held = { B: sec < 0.6, RB: sec < 0.6 };
    for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; }
    const px = g.ball.x;
    g.update(1 / 60);
    if (g.ball.lastTouch && g.ball.lastTouch.isGK) gkt = true;
    if (!cross && px <= HL && g.ball.x > HL) cross = { y: g.ball.y, z: g.ball.z };
    if (g.state !== 'play') break;
  }
  if (t.score) res.goal++; else if (gkt) res.save++; else if (cross && cross.y > 2.44) res.high++; else if (cross) res.wide++; else res.other++;
}
console.log(res);
