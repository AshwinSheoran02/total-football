// On-screen pad for phones/tablets: floating stick on the left, Xbox-style buttons on the right.
// Works whether the app is shown normally or rotated into landscape by CSS.
export function isTouchDevice() {
  return ('ontouchstart' in window || navigator.maxTouchPoints > 0) && window.matchMedia('(pointer: coarse)').matches;
}

export class TouchPad {
  // Phone layout: stick on the left (push it to the rim to sprint), three buttons on the right,
  // and a tap anywhere else on the pitch plays a lofted ball there (or switches to the nearest teammate when defending).
  constructor(root, input, app, onPause, onTap) {
    this.input = input; this.app = app; this.root = root; this.def = false;
    root.classList.remove('hidden');
    const zone = root.querySelector('#stickZone');
    const base = root.querySelector('#stickBase');
    const knob = root.querySelector('#stickKnob');
    let sid = null, ox = 0, oy = 0;
    const R = 58;
    const rot = () => app.classList.contains('rot');
    const toApp = (dx, dy) => (rot() ? [dy, -dx] : [dx, dy]);
    const toAppPoint = (cx, cy) => (rot() ? [cy, window.innerWidth - cx] : [cx, cy]);
    zone.addEventListener('pointerdown', (e) => {
      if (sid !== null) return;
      sid = e.pointerId; zone.setPointerCapture(sid);
      const [ax, ay] = toAppPoint(e.clientX, e.clientY);
      ox = e.clientX; oy = e.clientY;
      base.style.left = `${ax}px`; base.style.top = `${ay}px`; base.classList.add('on');
      knob.style.transform = 'translate(-50%,-50%)';
      e.preventDefault();
    });
    const move = (e) => {
      if (e.pointerId !== sid) return;
      let [dx, dy] = toApp(e.clientX - ox, e.clientY - oy);
      const d = Math.hypot(dx, dy);
      const sprint = d > R * 0.9;
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      knob.classList.toggle('sprint', sprint);
      const m = Math.min(1, d / R);
      const k = d > 6 ? m / (Math.hypot(dx, dy) || 1) : 0;
      input.touch.mx = dx * k; input.touch.my = -dy * k;
      input.touch.btn.RT = sprint;
      e.preventDefault();
    };
    const end = (e) => {
      if (e.pointerId !== sid) return;
      sid = null; input.touch.mx = 0; input.touch.my = 0; input.touch.btn.RT = false;
      base.classList.remove('on'); knob.classList.remove('sprint'); knob.style.transform = 'translate(-50%,-50%)';
    };
    zone.addEventListener('pointermove', move);
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
    // context buttons: data-att / data-def name the virtual pad button in attack / defence
    this.buttons = [...root.querySelectorAll('.tbtn[data-att]')];
    for (const el of this.buttons) {
      const on = (e) => {
        const b = this.def ? el.dataset.def : el.dataset.att;
        el._b = b; input.touch.btn[b] = true; el.classList.add('down');
        try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        e.preventDefault(); e.stopPropagation();
        if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) { /* ignore */ }
      };
      const off = () => { if (el._b) input.touch.btn[el._b] = false; el._b = null; el.classList.remove('down'); };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
    }
    // tap anywhere else = lofted pass to that spot / switch
    const tap = root.querySelector('#tapZone');
    const taps = new Map();
    tap.addEventListener('pointerdown', (e) => { taps.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() }); e.preventDefault(); });
    tap.addEventListener('pointerup', (e) => {
      const s = taps.get(e.pointerId); taps.delete(e.pointerId);
      if (!s) return;
      if (performance.now() - s.t < 350 && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 24) {
        onTap(e.clientX, e.clientY);
        const ping = root.querySelector('#tapPing');
        const [ax, ay] = toAppPoint(e.clientX, e.clientY);
        ping.style.left = `${ax}px`; ping.style.top = `${ay}px`;
        ping.classList.remove('go'); void ping.offsetWidth; ping.classList.add('go');
      }
    });
    tap.addEventListener('pointercancel', (e) => taps.delete(e.pointerId));
    root.querySelector('#tPause').addEventListener('pointerdown', (e) => { e.preventDefault(); onPause(); });
  }
  setContext(def) {
    if (def === this.def) return;
    this.def = def;
    for (const el of this.buttons) el.querySelector('span').textContent = def ? el.dataset.dl : el.dataset.al;
  }
  show(v) { this.root.classList.toggle('off', !v); }
}

// Keep the game in landscape on phones: real orientation lock where allowed, CSS rotation otherwise.
export function setupOrientation(app, onChange) {
  const touch = isTouchDevice();
  const apply = () => {
    const w = window.innerWidth, h = window.innerHeight;
    const rot = touch && h > w;
    app.classList.toggle('rot', rot);
    app.style.width = `${rot ? h : w}px`;
    app.style.height = `${rot ? w : h}px`;
    app.classList.toggle('compact', Math.min(w, h) < 520);
    onChange && onChange();
  };
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 150));
  apply();
  return {
    tryLock() {
      if (!touch) return;
      const el = document.documentElement;
      const lock = () => { try { const p = screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'); if (p && p.catch) p.catch(() => {}); } catch (_) { /* not allowed */ } };
      try {
        if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().then(lock).catch(() => {});
        else lock();
      } catch (_) { /* refused inside some viewers; CSS rotation covers it */ }
    },
  };
}
