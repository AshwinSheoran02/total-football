import { Game } from '../src/game.js';
import { HL } from '../src/constants.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
function mkInput() { const i = { mx: 0, my: 0 }; for (const b of BT) i[b] = { down: false, pressed: false, released: false }; return i; }
function setBtn(inp, held) { for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; } }
function run(g, inp, secs, held = {}, mx = 0, my = 0) { const n = Math.round(secs * 60); for (let i = 0; i < n; i++) { inp.mx = mx; inp.my = my; setBtn(inp, held); g.update(1 / 60); if (g.state !== 'play') break; } }
function setup(opts = {}) {
  const g = new Game({ human: 0, minutes: 6, replays: false });
  const inp = mkInput(); g.input = inp; g.camFwd = { x: 0, z: -1 };
  // skip kickoff
  g.state = 'play'; g.restart = null;
  const t = g.teams[0];
  return { g, inp, t };
}
function giveBall(g, p, x, z) { p.x = x; p.z = z; p.vx = p.vz = 0; p.yaw = Math.PI / 2 * p.team.side; g.ball.reset(x + 0.5 * p.team.side, z); g.ball.owner = p; g.ball.lastTouch = p; p.team.cp = p; p.touchT = 0; }
function clearArea(g, x, z, r, except = []) { for (const p of g.all) { if (except.includes(p) || p.isGK) continue; if (Math.hypot(p.x - x, p.z - z) < r) { p.z = p.z > 0 ? -30 : 30; } } }

// a) dribbling straight + turn
{
  let kept = 0, N = 20, adv = 0;
  for (let k = 0; k < N; k++) {
    const { g, inp, t } = setup(); const p = t.players[10]; giveBall(g, p, -20, 0); clearArea(g, -10, 0, 25, [p]);
    run(g, inp, 2.0, { RT: true }, 1, 0); run(g, inp, 1.0, {}, 0, 1); run(g, inp, 1.0, {}, -1, 0);
    if (g.ball.owner === p) kept++; adv += p.x + 20;
  }
  console.log(`dribble keep ${kept}/${N}, avg adv ${(adv / N).toFixed(1)} m`);
}
// b) passing to a teammate in direction
{
  let ok = 0, N = 20;
  for (let k = 0; k < N; k++) {
    const { g, inp, t } = setup(); const p = t.players[5]; giveBall(g, p, -10, 0); const r = t.players[8]; r.x = 5; r.z = 4; clearArea(g, -2, 2, 14, [p, r]);
    run(g, inp, 0.35, { A: true }, 1, 0); run(g, inp, 2.5, {}, 0, 0);
    if (g.ball.owner === r) ok++;
  }
  console.log(`pass completed ${ok}/${N}`);
}
// c) shooting from 16m vs keeper
{
  let goals = 0, saves = 0, wide = 0, N = 40;
  for (let k = 0; k < N; k++) {
    const { g, inp, t } = setup(); const p = t.players[10]; giveBall(g, p, HL - 17, (k % 3 - 1) * 4); clearArea(g, HL - 8, 0, 14, [p]);
    const aim = k % 2 ? 1 : -1;
    run(g, inp, 0.55, { B: true }, 0.3, aim); run(g, inp, 2.5, {}, 0, 0);
    const sc = t.score;
    if (sc) goals++; else if (g.ball.held && g.ball.held.isGK || (g.ball.lastTouch && g.ball.lastTouch.isGK)) saves++; else wide++;
  }
  console.log(`shots from 17m: goals ${goals}, saved ${saves}, missed ${wide} of ${N}`);
}
// d) finesse
{
  let goals = 0, N = 30;
  for (let k = 0; k < N; k++) {
    const { g, inp, t } = setup(); const p = t.players[10]; giveBall(g, p, HL - 19, 8); clearArea(g, HL - 8, 0, 16, [p]);
    run(g, inp, 0.6, { B: true, RB: true }, 0, 1); run(g, inp, 2.5, {}, 0, 0);
    if (t.score) goals++;
  }
  console.log(`finesse from 19m wide: goals ${goals}/${N}`);
}
// e) tackling an oncoming dribbler (user defends)
{
  let won = 0, fouls = 0, N = 30;
  for (let k = 0; k < N; k++) {
    const { g, inp, t } = setup(); const o = g.teams[1].players[10]; const d = t.players[2];
    o.x = 0; o.z = 0; o.yaw = -Math.PI / 2; g.ball.reset(-0.5, 0); g.ball.owner = o; d.x = -6; d.z = 0.3; t.cp = d;
    clearArea(g, -3, 0, 12, [o, d]);
    let tackled = false;
    for (let i = 0; i < 180 && g.state === 'play'; i++) {
      const dist = Math.hypot(o.x - d.x, o.z - d.z);
      const held = { A: true };
      if (!tackled && dist < 1.8) { held.B = true; tackled = true; }
      inp.mx = 0; inp.my = 0; setBtn(inp, held); g.update(1 / 60);
    }
    if (g.state !== 'play') fouls++; else if (g.ball.owner && g.ball.owner.team === t || (g.ball.lastTouch && g.ball.lastTouch.team === t)) won++;
  }
  console.log(`stand tackles won ${won}/${N}, fouls ${fouls}`);
}
