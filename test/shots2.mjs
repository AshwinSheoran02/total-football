import { Game } from '../src/game.js';
import { HL } from '../src/constants.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const f = (v) => v.toFixed(2);
for (let k = 0; k < 12; k++) {
  const inp = { mx: 0, my: 0 }; for (const b of BT) inp[b] = { down: false, pressed: false, released: false };
  const g = new Game({ human: 0, minutes: 6, replays: false }); g.input = inp; g.camFwd = { x: 0, z: -1 }; g.state = 'play'; g.restart = null;
  const t = g.teams[0]; const p = t.players[10];
  const z0 = (k % 3 - 1) * 4; p.x = HL - 17; p.z = z0; p.yaw = Math.PI / 2; g.ball.reset(p.x + 0.5, z0); g.ball.owner = p; t.cp = p;
  for (const q of g.all) if (q !== p && !q.isGK && Math.hypot(q.x - (HL - 8), q.z) < 14) q.z = q.z > 0 ? -30 : 30;
  const gk = g.teams[1].gk; const aim = k % 2 ? 1 : -1; let log = []; let dived = null;
  for (let i = 0; i < 180; i++) {
    const sec = i / 60; inp.mx = sec < 0.55 ? 0.3 : 0; inp.my = sec < 0.55 ? aim : 0;
    const held = { B: sec < 0.55 };
    for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; }
    g.update(1 / 60);
    if (gk.state === 'dive' && !dived) dived = `dive@${f(sec)} gkz=${f(gk.z)} ball(${f(g.ball.x)},${f(g.ball.z)}) h=${f(gk.dive.h)} spd=${f(gk.dive.speed)}`;
    if (g.state !== 'play') break;
  }
  console.log(`z0=${z0} aim=${aim} score=${t.score} state=${g.state} gk=${gk.state} held=${!!g.ball.held} | ${dived || 'no dive'} | last=${g.ball.lastTouch && g.ball.lastTouch.name}`);
}
