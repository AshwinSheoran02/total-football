import { Game } from '../src/game.js';
const g = new Game({ human: -1, minutes: 6, replays: false, autoContinue: true });
const out = {}; let pend = null;
const origKick = g.onKick.bind(g), origTouch = g.onTouch.bind(g);
g.onKick = (p, k, r) => { if (pend) { out[pend.type + ':none'] = (out[pend.type + ':none'] || 0) + 1; } pend = { type: k.type, team: p.team, r, p, t: g.time }; origKick(p, k, r); };
g.onTouch = (p, def) => { if (pend && p !== pend.p) { const key = pend.type + ':' + (p === pend.r ? 'recv' : p.team === pend.team ? 'mate' : 'opp') + (def ? 'D' : ''); out[key] = (out[key] || 0) + 1; pend = null; } origTouch(p, def); };
let frames = 0;
while (g.state !== 'fulltime' && frames < 60 * 60 * 10) { g.update(1 / 60); frames++; if (pend && g.state !== 'play' && g.state!=='kickoff' && g.state!=='restart') { out[pend.type + ':dead'] = (out[pend.type + ':dead'] || 0) + 1; pend = null; } }
console.log(g.teams[0].score, g.teams[1].score, JSON.stringify(g.teams.map(t=>t.stats)));
console.log(Object.entries(out).sort().map(([k, v]) => k + '=' + v).join('\n'));
