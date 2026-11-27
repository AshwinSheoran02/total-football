import { Game } from '../src/game.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const mk = () => { const i = { mx: 0, my: 0 }; for (const b of BT) i[b] = { down: false, pressed: false, released: false }; return i; };
let res = { contact: 0, miss: 0 };
for (let k = 0; k < 20; k++) {
  const g = new Game({ human: 0, minutes: 6, replays: false }); const inp = mk(); g.input = inp; g.state = 'play'; g.restart = null;
  const t = g.teams[0]; const o = g.teams[1].players[10]; const d = t.players[2];
  o.x = 0; o.z = 0; o.yaw = -Math.PI / 2; g.ball.reset(-0.5, 0); g.ball.owner = o; d.x = -6; d.z = 0.3; t.cp = d;
  for (const q of g.all) if (q !== o && q !== d && !q.isGK && Math.hypot(q.x + 3, q.z) < 12) q.z = q.z > 0 ? -30 : 30;
  let tackled = false, info = '';
  for (let i = 0; i < 180 && g.state === 'play'; i++) {
    const dist = Math.hypot(o.x - d.x, o.z - d.z);
    const held = { A: true }; if (!tackled && dist < 1.8) { held.B = true; tackled = true; info = `at dist ${dist.toFixed(2)} ballFromD ${Math.hypot(g.ball.x - d.x, g.ball.z - d.z).toFixed(2)} oSpd ${o.speed().toFixed(1)} dSt ${d.state}`; }
    for (const b of BT) { const dd = !!held[b]; const s = inp[b]; s.pressed = dd && !s.down; s.released = !dd && s.down; s.down = dd; }
    g.update(1 / 60);
    if (d.tk && d.tk.done && !info.includes('done')) info += ` done@${d.stT.toFixed(2)} owner=${g.ball.owner ? g.ball.owner.name : '-'}`;
  }
  console.log(info, '| final owner', g.ball.owner ? g.ball.owner.name : '-', 'last', g.ball.lastTouch && g.ball.lastTouch.name);
}
