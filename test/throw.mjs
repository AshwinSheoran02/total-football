import { Game } from '../src/game.js';
const g = new Game({ human: -1, minutes: 6, replays: false, autoContinue: true });
const f = (v) => v.toFixed(2);
let watch = null, n = 0;
const origKick = g.onKick.bind(g);
g.onKick = (p, k, r) => { origKick(p, k, r); if (k.type === 'throwin') { watch = { t: g.time, p, r }; console.log(`THROW by ${p.name} at (${f(p.x)},${f(p.z)}) yaw=${f(p.yaw)} -> ${r ? r.name + ' (' + f(r.x) + ',' + f(r.z) + ')' : 'none'} ball (${f(g.ball.x)},${f(g.ball.y)},${f(g.ball.z)}) v=(${f(g.ball.vx)},${f(g.ball.vy)},${f(g.ball.vz)})`); n++; } };
const origStop = g.showMsg.bind(g);
g.showMsg = (t, d) => { if (watch && g.time - watch.t < 4) console.log(`   -> ${t} after ${f(g.time - watch.t)}s ball (${f(g.ball.x)},${f(g.ball.z)}) last=${g.ball.lastTouch && g.ball.lastTouch.name}`); watch = null; origStop(t, d); };
let frames = 0;
while (frames < 60 * 600 && n < 12) { g.update(1 / 60); frames++; }
