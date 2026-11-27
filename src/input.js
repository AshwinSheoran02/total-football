// Keyboard layout mirrors an Xbox pad in EA FC:
// left stick = WASD, face buttons on the arrows (Up=Y, Down=A, Left=X, Right=B),
// RT = Left Shift (sprint), LT = Right Shift (close control / jockey), LB = E (switch), RB = / or Right Alt (modifier).
// A real controller and the on-screen touch pad feed the same virtual buttons.
export const KEYMAP = {
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  ArrowDown: 'A', ArrowRight: 'B', ArrowLeft: 'X', ArrowUp: 'Y',
  ShiftLeft: 'RT', ShiftRight: 'LT', KeyE: 'LB', Slash: 'RB', AltRight: 'RB',
};
export const BTNS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT'];
const PAD_IDX = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7 };

export class Input {
  constructor() {
    this.keys = new Set();
    this.mx = 0; this.my = 0;
    for (const b of BTNS) this[b] = { down: false, pressed: false, released: false };
    this.touch = { mx: 0, my: 0, btn: {} };
    this.blocked = new Set();
    this.onKey = null;          // edge events for menus: keyboard codes plus 'PadA', 'PadB', 'PadUp', ...
    this.padPrev = {};
    this.lastDevice = 'keyboard';
    window.addEventListener('keydown', (e) => {
      if (KEYMAP[e.code] || e.code === 'Space' || e.code === 'AltLeft' || e.code === 'Tab') e.preventDefault();
      this.lastDevice = 'keyboard';
      if (!e.repeat && this.onKey) this.onKey(e.code);
      this.keys.add(e.code);
    }, { passive: false });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'AltRight') e.preventDefault(); });
    window.addEventListener('blur', () => this.keys.clear());
  }

  pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  poll() {
    const k = this.keys;
    let mx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    let my = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    const down = {};
    for (const [code, b] of Object.entries(KEYMAP)) if (PAD_IDX[b] !== undefined) down[b] = down[b] || k.has(code);
    const p = this.pad();
    if (p) {
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      if (Math.hypot(ax, ay) > 0.18) { mx = ax; my = -ay; this.lastDevice = 'pad'; }
      const B = p.buttons;
      const pr = (i) => !!(B[i] && (B[i].pressed || B[i].value > 0.4));
      for (const [b, i] of Object.entries(PAD_IDX)) { if (pr(i)) { down[b] = true; this.lastDevice = 'pad'; } }
      const dU = pr(12), dD = pr(13), dL = pr(14), dR = pr(15);
      if (dU) my = 1; if (dD) my = -1; if (dL) mx = -1; if (dR) mx = 1;
      // menu edge events (D-pad, stick flicks, A/B/Start)
      const nav = { PadUp: dU || ay < -0.6, PadDown: dD || ay > 0.6, PadLeft: dL || ax < -0.6, PadRight: dR || ax > 0.6, PadA: pr(0), PadB: pr(1), PadStart: pr(9) || pr(8) };
      for (const [n, v] of Object.entries(nav)) { if (v && !this.padPrev[n] && this.onKey) this.onKey(n); this.padPrev[n] = v; }
    }
    const t = this.touch;
    if (Math.hypot(t.mx, t.my) > 0.1) { mx = t.mx; my = t.my; }
    for (const b of BTNS) if (t.btn[b]) down[b] = true;
    const m = Math.hypot(mx, my);
    if (m > 1) { mx /= m; my /= m; }
    this.mx = mx; this.my = my;
    for (const b of BTNS) {
      const s = this[b];
      let d = !!down[b];
      if (this.blocked.has(b)) { if (!d) this.blocked.delete(b); d = false; }
      s.pressed = d && !s.down; s.released = !d && s.down; s.down = d;
    }
  }
  // ignore any button currently held until it is let go (so a skip press doesn't also play a pass)
  block() { for (const b of BTNS) { if (this[b].down || this.touch.btn[b]) this.blocked.add(b); this[b] = { down: false, pressed: false, released: false }; } }
  clear() { this.keys.clear(); this.touch.btn = {}; this.touch.mx = 0; this.touch.my = 0; for (const b of BTNS) this[b] = { down: false, pressed: false, released: false }; }
}
