import { Game } from '../src/game.js';
import { HL, HW } from '../src/constants.js';
import * as match from '../src/match.js';
const BT = ['A','B','X','Y','LB','RB','LT','RT'];
function mk() { const inp = { mx: 0, my: 0 }; for (const b of BT) inp[b] = { down: false, pressed: false, released: false }; return inp; }
function step(g, inp, held, mx = 0, my = 0) { inp.mx = mx; inp.my = my; for (const b of BT) { const d = !!held[b]; const s = inp[b]; s.pressed = d && !s.down; s.released = !d && s.down; s.down = d; } g.update(1 / 60); }
function trial(type, btn, extra = {}) {
  const g = new Game({ human: 0, minutes: 6, replays: false }); const inp = mk(); g.input = inp; g.camFwd = { x: 0, z: -1 };
  const t = g.teams[0], o = g.teams[1];
  if (type !== 'kickoff') {
    g.state = 'play'; g.restart = null;
    const r = { corner: { type: 'corner', team: t, x: HL, z: HW }, throwin: { type: 'throwin', team: t, x: 10, z: -HW }, goalkick: { type: 'goalkick', team: t, x: -HL, z: 1 },
      freekick: { type: 'freekick', team: t, x: HL - 24, z: 3 }, penalty: { type: 'penalty', team: t, x: 0, z: 0 } }[type];
    match.stopPlay(g, type.toUpperCase(), r);
    for (let i = 0; i < 200 && g.state !== 'restart'; i++) step(g, inp, {});
  }
  const taker = g.restart && g.restart.taker; const isCp = taker === t.cp;
  for (let i = 0; i < 30; i++) step(g, inp, {}, extra.mx || 0, extra.my || 0);
  for (let i = 0; i < (extra.hold || 24); i++) step(g, inp, { [btn]: true, ...(extra.mods || {}) }, extra.mx || 0, extra.my || 0);
  let stateAfter = null, firstTouch = null;
  const ot = g.onTouch.bind(g); g.onTouch = (p, d) => { if (!firstTouch) firstTouch = p.team === t ? 'mate:' + p.name : 'opp:' + p.name; ot(p, d); };
  for (let i = 0; i < 240; i++) { step(g, inp, {}); if (i === 40) stateAfter = g.state; if (g.state === 'goal' || g.state === 'stopped') break; }
  return `${type.padEnd(9)} taker=${taker ? taker.name : '-'} cp=${isCp} state@0.7s=${stateAfter} first=${firstTouch} final=${g.state} score=${t.score}`;
}
console.log(trial('kickoff', 'A'));
console.log(trial('throwin', 'A', { my: 0.2, mx: 1 }));
console.log(trial('corner', 'X'));
console.log(trial('goalkick', 'X'));
console.log(trial('freekick', 'B', { mods: { RB: true }, my: 1, hold: 40 }));
console.log(trial('penalty', 'B', { my: 1, hold: 36 }));
console.log(trial('penalty', 'B', { my: -1, hold: 36 }));
