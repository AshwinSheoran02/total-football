import { Game } from '../src/game.js';
const N = +(process.argv[2] || 1);
const mins = +(process.argv[3] || 6);
let agg = { goals: 0, shots: 0, onT: 0, fouls: 0, corners: 0, offs: 0, passes: 0, ok: 0, throw: 0, gk: 0, fk: 0, pen: 0 };
for (let m = 0; m < N; m++) {
  const g = new Game({ human: -1, minutes: mins, replays: false, autoContinue: true });
  const dt = 1 / 60;
  let frames = 0, stateT = {}, lastState = g.state, inState = 0, maxIn = {}, restarts = {};
  let stillT = 0, maxStill = 0;
  const origStop = g.showMsg.bind(g);
  g.showMsg = (t, d) => { restarts[t] = (restarts[t] || 0) + 1; origStop(t, d); };
  while (g.state !== 'fulltime' && frames < 60 * 60 * 30) {
    g.update(dt); frames++;
    stateT[g.state] = (stateT[g.state] || 0) + dt;
    if (g.state === lastState) inState += dt; else { maxIn[lastState] = Math.max(maxIn[lastState] || 0, inState); inState = 0; lastState = g.state; }
    if (g.state === 'play') { if (g.ball.speed < 0.05 && !g.ball.owner && !g.ball.held) { stillT += dt; maxStill = Math.max(maxStill, stillT); } else stillT = 0; }
    for (const p of g.all) if (!isFinite(p.x) || !isFinite(p.z)) { console.log('NaN player', p.name, g.state); process.exit(1); }
    if (!isFinite(g.ball.x) || !isFinite(g.ball.y)) { console.log('NaN ball', g.state); process.exit(1); }
  }
  const [a, b] = g.teams;
  const tot = a.stats.possT + b.stats.possT || 1;
  console.log(`Match ${m + 1}: ${a.def.short} ${a.score}-${b.score} ${b.def.short} | frames ${frames} | clock ${(g.clock / 60).toFixed(1)}`);
  console.log(`  shots ${a.stats.shots}/${b.stats.shots} onT ${a.stats.onTarget}/${b.stats.onTarget} poss ${(a.stats.possT / tot * 100).toFixed(0)}% passes ${a.stats.passesOk}/${a.stats.passes} ${b.stats.passesOk}/${b.stats.passes} fouls ${a.stats.fouls}/${b.stats.fouls} corners ${a.stats.corners}/${b.stats.corners} offs ${a.stats.offsides}/${b.stats.offsides}`);
  console.log('  restarts', JSON.stringify(restarts));
  console.log('  stateT', JSON.stringify(Object.fromEntries(Object.entries(stateT).map(([k, v]) => [k, +v.toFixed(1)]))), 'maxIn', JSON.stringify(Object.fromEntries(Object.entries(maxIn).map(([k, v]) => [k, +v.toFixed(1)]))), 'maxStill', maxStill.toFixed(1));
  console.log('  goals', g.goals.map((x) => `${x.name}${x.og ? '(og)' : ''} ${Math.floor(x.clock / 60)}'`).join(', '));
  agg.goals += a.score + b.score; agg.shots += a.stats.shots + b.stats.shots; agg.onT += a.stats.onTarget + b.stats.onTarget;
  agg.fouls += a.stats.fouls + b.stats.fouls; agg.corners += a.stats.corners + b.stats.corners; agg.offs += a.stats.offsides + b.stats.offsides;
  agg.passes += a.stats.passes + b.stats.passes; agg.ok += a.stats.passesOk + b.stats.passesOk;
}
console.log('AVG per match', Object.fromEntries(Object.entries(agg).map(([k, v]) => [k, +(v / N).toFixed(1)])));
