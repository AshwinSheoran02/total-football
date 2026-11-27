// Squads: 2026-27 season. Barcelona = XI from the 25 Oct 2026 Clasico.
// Real Madrid = same match XI with Courtois and Vinicius Jr. restored (both missed it: illness / suspension).
// Ratings are this game's own estimates (pace, shooting, passing, dribbling, defending, physical, goalkeeping).

const P = (num, name, role, pac, sho, pas, dri, def, phy, gk = 0) => ({ num, name, role, r: { pac, sho, pas, dri, def, phy, gk } });

// 4-2-3-1. line: -1 GK, 0 back four, 1 double pivot, 2 attacking three, 3 striker. z: -1 left .. +1 right (facing the attack)
export const FORMATION = [
  { role: 'GK', line: -1, z: 0 },
  { role: 'RB', line: 0, z: 0.86 },
  { role: 'CB', line: 0, z: 0.3 },
  { role: 'CB', line: 0, z: -0.3 },
  { role: 'LB', line: 0, z: -0.86 },
  { role: 'DM', line: 1, z: 0.27 },
  { role: 'DM', line: 1, z: -0.27 },
  { role: 'RW', line: 2, z: 0.8 },
  { role: 'AM', line: 2, z: 0 },
  { role: 'LW', line: 2, z: -0.8 },
  { role: 'ST', line: 3, z: 0 },
];

export const TEAMS = {
  bar: {
    id: 'bar', name: 'Barcelona', short: 'BAR', coach: 'Hansi Flick',
    kit: {
      shirt: '#1c4aa8', shirt2: '#a5133f', stripes: true, sleeve: '#1c4aa8', collar: '#a5133f',
      shorts: '#162b66', socks: '#a5133f', sockTop: '#1c4aa8', num: '#f3c94a',
      gkShirt: '#f2892a', gkShorts: '#f2892a', gkSocks: '#f2892a', gkNum: '#1a1a1a',
      radar: '#d22d62', ui: '#a5133f', ui2: '#1c4aa8',
    },
    players: [
      P(1, 'J. García', 'GK', 52, 20, 62, 40, 30, 76, 87),
      P(12, 'Espart', 'RB', 80, 48, 71, 73, 72, 68),
      P(5, 'Cubarsí', 'CB', 72, 42, 83, 73, 85, 74),
      P(18, 'G. Martín', 'CB', 74, 42, 73, 71, 79, 77),
      P(2, 'Cancelo', 'LB', 78, 72, 84, 84, 74, 66),
      P(16, 'Rodri', 'DM', 62, 80, 90, 84, 87, 85),
      P(8, 'Pedri', 'DM', 76, 76, 92, 91, 70, 68),
      P(10, 'Lamine Yamal', 'RW', 89, 84, 88, 95, 35, 66),
      P(7, 'Fermín', 'AM', 80, 82, 81, 84, 62, 74),
      P(17, 'Gordon', 'LW', 91, 80, 78, 84, 48, 74),
      P(11, 'Raphinha', 'ST', 89, 87, 84, 87, 50, 74),
    ],
  },
  rma: {
    id: 'rma', name: 'Real Madrid', short: 'RMA', coach: 'José Mourinho',
    kit: {
      shirt: '#f4f4f1', shirt2: '#f4f4f1', stripes: false, sleeve: '#f4f4f1', collar: '#1c2b5e',
      shorts: '#f4f4f1', socks: '#f4f4f1', sockTop: '#1c2b5e', num: '#1c2b5e',
      gkShirt: '#2c9a5f', gkShorts: '#2c9a5f', gkSocks: '#2c9a5f', gkNum: '#0f2a1a',
      radar: '#ffffff', ui: '#e9e9e6', ui2: '#1c2b5e',
    },
    players: [
      P(1, 'Courtois', 'GK', 50, 20, 60, 38, 30, 80, 89),
      P(8, 'Valverde', 'RB', 85, 82, 84, 83, 80, 86),
      P(16, 'Konaté', 'CB', 80, 42, 67, 66, 86, 88),
      P(4, 'Huijsen', 'CB', 75, 48, 81, 74, 82, 80),
      P(17, 'Cucurella', 'LB', 80, 56, 77, 78, 80, 77),
      P(14, 'Tchouaméni', 'DM', 72, 73, 81, 78, 85, 85),
      P(20, 'Bernardo', 'DM', 70, 78, 88, 88, 68, 68),
      P(15, 'Arda Güler', 'RW', 76, 84, 88, 87, 50, 62),
      P(5, 'Bellingham', 'AM', 79, 85, 85, 88, 72, 84),
      P(7, 'Vinícius Jr.', 'LW', 94, 83, 80, 92, 30, 68),
      P(10, 'Mbappé', 'ST', 95, 92, 81, 91, 35, 78),
    ],
  },
};
