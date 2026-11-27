import { Game } from '../src/game.js';
import { tapAction } from '../src/human.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
function mkInput() { const i = { mx: 0, my: 0 }; for (const b of BT) i[b] = { down: false, pressed: false, released: false }; return i; }
function run(g, secs) { for (let i = 0; i < secs * 60; i++) { g.update(1 / 60); if (g.state !== 'play') break; } }
function setup() { const g = new Game({ human: 0, minutes: 6, replays: false }); g.input = mkInput(); g.camFwd = { x: 0, z: -1 }; g.state = 'play'; g.restart = null; return { g, t: g.teams[0] }; }
function giveBall(g, p, x, z) { p.x = x; p.z = z; p.vx = p.vz = 0; p.yaw = Math.PI / 2 * p.team.side; g.ball.reset(x + 0.5 * p.team.side, z); g.ball.owner = p; g.ball.lastTouch = p; p.team.cp = p; p.touchT = 0; }
// lofted pass by tap
let ok = 0, kicked = 0, maxY = 0, landErr = 0; const N = 20;
for (let k = 0; k < N; k++) {
  const { g, t } = setup(); const s = t.side; const p = t.players[5]; giveBall(g, p, -10 * s, 0);
  const r = t.players[9]; for (const q of g.all) if (q !== p && !q.isGK && Math.hypot(q.x - p.x, q.z - p.z) < 6) q.z = 20; r.x = 15 * s; r.z = -18; for (const q of g.all) if (q.team !== t && !q.isGK && Math.hypot(q.x - 15 * s, q.z + 18) < 10) q.z = 25;
  tapAction(g, 16 * s, -19);
  let my = 0, land = null;
  for (let i = 0; i < 240; i++) { g.update(1 / 60); my = Math.max(my, g.ball.y); if (!land && my > 1 && g.ball.y < 0.3) land = { x: g.ball.x, z: g.ball.z }; if (g.state !== 'play') break; }
  if (my > 1) kicked++; maxY += my; if (land) landErr += Math.hypot(land.x - 16 * s, land.z + 19);
  if (g.ball.owner === r || (g.ball.lastTouch && g.ball.lastTouch.team === t && g.ball.lastTouch !== p)) ok++;
}
console.log(`tap loft: lofted ${kicked}/${N}, teammate reached ${ok}/${N}, avg apex ${(maxY / N).toFixed(1)} m, avg landing err ${(landErr / Math.max(1, kicked)).toFixed(1)} m`);
// switch by tap when defending
{
  const { g, t } = setup(); const o = g.teams[1]; const c = o.players[9]; giveBall(g, c, 5, 5); const before = t.cp;
  const target = t.players[2]; tapAction(g, target.x, target.z);
  console.log('tap switch:', t.cp === target ? 'ok' : `fail (${t.cp && t.cp.name})`, before && before.name, '->', t.cp && t.cp.name);
}
