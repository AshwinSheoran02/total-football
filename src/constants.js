// World: x along the pitch length, z across the width, y up. Metres and seconds.
export const HL = 52.5;          // half length
export const HW = 34;            // half width
export const GOAL_HW = 3.66;     // half goal width
export const GOAL_H = 2.44;
export const GOAL_D = 2.0;       // net depth
export const BOX_D = 16.5;
export const BOX_HW = 20.16;
export const SIX_D = 5.5;
export const SIX_HW = 9.16;
export const PEN_D = 11;
export const CIRCLE_R = 9.15;

export const BALL_R = 0.11;
export const G = 9.81;
export const DRAG_K = 0.0125;    // quadratic air drag per metre (0.5*rho*Cd*A/m)
export const ROLL_C = 0.8;       // rolling resistance on grass, m/s^2
export const MAGNUS = 0.0045;    // lift from spin
export const POST_R = 0.06;

export const PASS_TYPES = new Set(['pass', 'driven', 'through', 'lobthrough', 'lob', 'cross', 'clear', 'gkthrow', 'gkkick', 'throwin', 'headpass']);
export const SHOT_TYPES = new Set(['shot', 'finesse', 'chip', 'headshot', 'volley']);
export const LOFT_TYPES = new Set(['lob', 'cross', 'lobthrough', 'chip', 'clear', 'gkkick']);

// Difficulty changes how well the CPU thinks, not how fast it runs.
// press: 0 contain only, 1 press + tackle, 2 press plus a second man cutting the passing lane
// vision: appetite for progressive/through passes; risk: how much it respects interception lanes
export const DIFF = {
  easy:   { react: 1.4,  dec: 1.5,  err: 1.3,  tackle: 0.45, steal: 0.45, noise: 0.42, press: 0, vision: 0.65, risk: 0.75, gk: 0.9,  hold: 0.7 },
  normal: { react: 1.0,  dec: 1.0,  err: 1.0,  tackle: 0.7,  steal: 0.65, noise: 0.2,  press: 1, vision: 1.0,  risk: 1.0,  gk: 1.0,  hold: 0.45 },
  hard:   { react: 0.82, dec: 0.75, err: 0.86, tackle: 0.95, steal: 0.85, noise: 0.06, press: 2, vision: 1.3,  risk: 1.3,  gk: 1.04, hold: 0.3 },
};
