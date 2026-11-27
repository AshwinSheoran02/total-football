// Procedural match audio: crowd bed, kicks, whistle, woodwork, net.
export class Sound {
  constructor() { this.ctx = null; this.muted = false; this.excite = 0; this.roar = 0; this.volume = 0.45; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { this.ctx = null; return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.6 * this.volume; this.master.connect(c.destination);
    const len = c.sampleRate * 3;
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.035 * w) / 1.035; d[i] = last * 3.2 + w * 0.12; }
    }
    this.noise = buf;
    const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
    this.crowdF = c.createBiquadFilter(); this.crowdF.type = 'bandpass'; this.crowdF.frequency.value = 520; this.crowdF.Q.value = 0.5;
    this.crowdG = c.createGain(); this.crowdG.gain.value = 0.0;
    src.connect(this.crowdF); this.crowdF.connect(this.crowdG); this.crowdG.connect(this.master); src.start();
    const src2 = c.createBufferSource(); src2.buffer = buf; src2.loop = true; src2.playbackRate.value = 0.7;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    this.rumbleG = c.createGain(); this.rumbleG.gain.value = 0.0;
    src2.connect(lp); lp.connect(this.rumbleG); this.rumbleG.connect(this.master); src2.start();
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.6 * this.volume; }
  setVolume(v) { this.volume = v; if (this.master && !this.muted) this.master.gain.value = 0.6 * v; }

  update(dt, g) {
    if (!this.ctx) return;
    const b = g.ball;
    let target = 0.25;
    if (g.state === 'play' || g.state === 'restart') {
      for (const t of g.teams) {
        const ax = b.x * t.side;
        if (ax > 25) target = Math.max(target, 0.32 + (ax - 25) / 27 * 0.3);
      }
    }
    if (g.state === 'halftime' || g.state === 'fulltime') target = 0.18;
    this.excite += (target - this.excite) * Math.min(1, dt * 1.5);
    this.roar = Math.max(0, this.roar - dt * 0.18);
    const v = this.excite + this.roar;
    const t = this.ctx.currentTime;
    this.crowdG.gain.setTargetAtTime(0.09 * v + 0.015, t, 0.15);
    this.rumbleG.gain.setTargetAtTime(0.12 * v + 0.025, t, 0.2);
    this.crowdF.frequency.setTargetAtTime(480 + v * 520, t, 0.2);
  }

  event(e) {
    if (!this.ctx || this.muted) return;
    switch (e.type) {
      case 'kick': this.kick(Math.min(1, e.v / 30)); break;
      case 'header': this.kick(0.35, 200); break;
      case 'touch': this.kick(0.12, 220); break;
      case 'tackle': case 'block': this.kick(0.3, 120); break;
      case 'bounce': this.kick(Math.min(0.25, e.v / 30), 160); break;
      case 'whistle': this.whistle(e.kind); break;
      case 'post': this.post(); this.roar = Math.max(this.roar, 0.5); break;
      case 'net': this.netSound(); break;
      case 'goal': this.roar = 1.2; break;
      case 'save': this.roar = Math.max(this.roar, 0.45); this.kick(0.3, 150); break;
      case 'shot': this.roar = Math.max(this.roar, 0.2); break;
    }
  }

  kick(p, f0 = 140) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35 * p + 0.03, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.16);
    const n = c.createBufferSource(); n.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    const ng = c.createGain(); ng.gain.setValueAtTime(0.25 * p, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    n.connect(hp); hp.connect(ng); ng.connect(this.master); n.start(t, Math.random() * 2, 0.05);
  }

  whistle(kind) {
    const c = this.ctx;
    const blasts = kind === 'full' ? [[0, 0.35], [0.5, 0.35], [1.0, 1.1]] : kind === 'half' ? [[0, 0.35], [0.5, 0.9]] : kind === 'long' ? [[0, 0.75]] : [[0, 0.28]];
    for (const [d, len] of blasts) {
      const t = c.currentTime + d;
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 2950;
      const lfo = c.createOscillator(); lfo.frequency.value = 34; const lg = c.createGain(); lg.gain.value = 160;
      lfo.connect(lg); lg.connect(o.frequency);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.02); g.gain.setValueAtTime(0.09, t + len - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); g.connect(this.master); o.start(t); lfo.start(t); o.stop(t + len + 0.02); lfo.stop(t + len + 0.02);
    }
  }

  post() {
    const c = this.ctx, t = c.currentTime;
    for (const [f, a] of [[880, 0.2], [1390, 0.12], [2210, 0.07]]) {
      const o = c.createOscillator(); o.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.75);
    }
  }

  netSound() {
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
    const g = c.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    n.connect(bp); bp.connect(g); g.connect(this.master); n.start(t, Math.random(), 0.4);
  }
}
