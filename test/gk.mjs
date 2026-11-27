import { Game } from '../src/game.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
const mk = () => { const i = { mx: 0, my: 0 }; for (const b of BT) i[b] = { down: false, pressed: false, released: false }; return i; };
const step = (g, inp, held = {}, mx = 0, my = 0) => { inp.mx = mx; inp.my = my; for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; } g.update(1 / 60); };
// 1) human keeper with the ball at his feet: control passes to him and A plays it
{ const g = new Game({ human: 0, minutes: 6, replays: false }); const inp = mk(); g.input = inp; g.state = 'play'; g.restart = null;
  const t = g.teams[0], gk = t.gk; gk.x = -40; gk.z = 2; g.ball.reset(-39.3, 2); g.ball.lastTouch = t.players[2]; g.ball.lastKickType = 'pass';
  for (const o of g.teams[1].players) if (Math.hypot(o.x + 40, o.z) < 15) o.x = 0;
  for (let i = 0; i < 30; i++) step(g, inp);
  const cpIsGK = t.cp === gk, own = g.ball.owner === gk;
  for (let i = 0; i < 12; i++) step(g, inp, { A: true }, 1, 0); for (let i = 0; i < 60; i++) step(g, inp);
  console.log(`human GK feet: owner=${own} cp=GK ${cpIsGK} -> after A: ball moving ${g.ball.speed.toFixed(1)}, cp=${t.cp.name}`); }
// 2) human keeper holding: walk with stick, then kick with X
{ const g = new Game({ human: 0, minutes: 6, replays: false }); const inp = mk(); g.input = inp; g.state = 'play'; g.restart = null;
  const t = g.teams[0], gk = t.gk; gk.x = -50; gk.z = 0; g.ball.reset(gk.x + 0.3, 0); g.gkCatch(gk);
  for (let i = 0; i < 40; i++) step(g, inp, {}, 0, 1);
  const moved = Math.abs(gk.z) > 0.3;
  for (let i = 0; i < 20; i++) step(g, inp, { X: true }, 1, 0); for (let i = 0; i < 30; i++) step(g, inp);
  console.log(`human GK hands: walked=${moved} (z=${gk.z.toFixed(2)}) -> kicked: held=${!!g.ball.held} ballSpeed=${g.ball.speed.toFixed(1)}`); }
// 3) CPU keeper with the ball at his feet plays it out
{ const g = new Game({ human: 0, minutes: 6, replays: false }); const inp = mk(); g.input = inp; g.state = 'play'; g.restart = null;
  const t = g.teams[1], gk = t.gk; gk.x = 38; gk.z = 0; g.ball.reset(37.4, 0); g.ball.owner = gk; g.ball.lastTouch = gk;
  let tt = 0; while (g.ball.owner === gk && tt < 5) { step(g, inp); tt += 1 / 60; }
  console.log(`CPU GK feet: released after ${tt.toFixed(2)}s`); }
