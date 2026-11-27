import { Game } from '../src/game.js';
const g = new Game({ human: -1, minutes: 6, replays: false, autoContinue: true });
const c = {}; const o = g.onKick.bind(g);
g.onKick = (p, k, r) => { const key = k.type + (p.state === 'header' ? '(head)' : ''); c[key] = (c[key] || 0) + 1; o(p, k, r); };
let f = 0; while (g.state !== 'fulltime' && f < 60 * 60 * 10) { g.update(1 / 60); f++; }
console.log(JSON.stringify(c));
