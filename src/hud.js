import { HL, HW, BOX_D, BOX_HW, CIRCLE_R } from './constants.js';
import { clamp } from './util.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class Hud {
  constructor() {
    this.el = {
      clock: $('clock'), h: $('hName'), a: $('aName'), hs: $('hScore'), as: $('aScore'), hc: $('hChip'), ac: $('aChip'),
      msg: $('msg'), banner: $('banner'), labels: $('labels'), power: $('power'), powerFill: $('powerFill'),
      radar: $('radar'), fade: $('fade'), replay: $('replayTag'), hint: $('hint'), skip: $('skipTag'), edge: $('ballEdge'),
    };
    this.rctx = this.el.radar.getContext('2d');
    this.labelEls = new Map();
    this.msgShown = null; this.radarT = 0;
  }

  setGame(g) {
    this.g = g;
    const [h, a] = g.teams;
    this.el.h.textContent = h.def.short; this.el.a.textContent = a.def.short;
    this.el.hc.style.background = `linear-gradient(90deg, ${h.def.kit.ui2} 0 50%, ${h.def.kit.ui} 50%)`;
    this.el.ac.style.background = `linear-gradient(90deg, ${a.def.kit.ui} 0 50%, ${a.def.kit.ui2} 50%)`;
    this.el.labels.innerHTML = ''; this.labelEls.clear();
    this.el.banner.className = ''; this.el.msg.className = '';
  }

  update(view, dt) {
    const g = this.g;
    const [h, a] = g.teams;
    const m = Math.floor(g.clock / 60), s = Math.floor(g.clock % 60);
    this.el.clock.textContent = `${m}:${String(s).padStart(2, '0')}`;
    this.el.hs.textContent = h.score; this.el.as.textContent = a.score;
    this.el.fade.style.opacity = view.replay ? 0 : g.fade;
    this.el.replay.style.display = view.replay ? 'block' : 'none';
    // messages
    if (g.msg && g.msg !== this.msgShown) {
      this.msgShown = g.msg;
      this.el.msg.textContent = g.msg.text;
      this.el.msg.className = 'show' + (g.msg.text.startsWith('GOAL') ? ' goal' : '');
      clearTimeout(this.msgTimer);
      this.msgTimer = setTimeout(() => { this.el.msg.className = ''; }, g.msg.dur * 1000);
    }
    const goalish = !view.replay && (g.state === 'goal' || g.state === 'replaywait') && g.goalT > 0.6;
    this.el.skip.style.display = view.replay || goalish ? 'flex' : 'none';
    this.edgeArrow(view, g);
    this.labels(view);
    this.powerBar(view);
    this.radarT -= dt;
    if (this.radarT <= 0) { this.radarT = 1 / 30; this.radar(); }
  }

  edgeArrow(view, g) {
    const el = this.el.edge;
    if (view.replay || !(g.state === 'play' || g.state === 'restart')) { el.style.display = 'none'; return; }
    const b = view.ball.position;
    const pr = view.project(b.x, b.y, b.z);
    const W = view.canvas.clientWidth, H = view.canvas.clientHeight;
    const off = !pr.vis || pr.x < 0 || pr.y < 0 || pr.x > W || pr.y > H;
    if (!off) { el.style.display = 'none'; return; }
    const cx = W / 2, cy = H / 2;
    let dx = pr.x - cx, dy = pr.y - cy;
    if (!pr.vis) { dx = -dx; dy = -dy; }
    const k = Math.min((W / 2 - 28) / Math.abs(dx || 1e-6), (H / 2 - 28) / Math.abs(dy || 1e-6));
    el.style.display = 'block';
    el.style.transform = `translate(${(cx + dx * k).toFixed(0)}px, ${(cy + dy * k).toFixed(0)}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }

  goalBanner(g) {
    const lg = g.lastGoal; if (!lg) return;
    const t = g.teams[lg.team];
    const name = lg.og ? `${lg.name} (o.g.)` : lg.name;
    this.el.banner.innerHTML = `<div class="bTop">GOAL &nbsp;${esc(t.def.name.toUpperCase())}</div><div class="bMain"><span class="bNum">${lg.og ? '' : esc(lg.num)}</span>${esc(name.toUpperCase())} <span class="bMin">${Math.floor(lg.clock / 60) + 1}'</span></div>`;
    this.el.banner.style.setProperty('--tc', t.def.kit.ui);
    this.el.banner.style.setProperty('--tc2', t.def.kit.ui2);
    this.el.banner.className = 'show';
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => { this.el.banner.className = ''; }, 4200);
  }

  labels(view) {
    const g = this.g;
    const want = new Map();
    const b = g.ball;
    const hide = !!view.replay || g.state === 'halftime' || g.state === 'fulltime';
    if (!hide) {
      for (const t of g.teams) {
        if (t.human && t.cp) want.set(t.cp, 'me');
        else {
          let p = b.owner && b.owner.team === t ? b.owner : null;
          if (!p) { let bd = 1e9; for (const q of t.players) { if (q.isGK) continue; const d = Math.hypot(q.x - b.x, q.z - b.z); if (d < bd) { bd = d; p = q; } } }
          if (p) want.set(p, 'cpu');
        }
      }
    }
    for (const [p, el] of this.labelEls) if (!want.has(p)) { el.remove(); this.labelEls.delete(p); }
    for (const [p, kind] of want) {
      let el = this.labelEls.get(p);
      if (!el) {
        el = document.createElement('div');
        el.className = 'plabel ' + kind;
        el.innerHTML = `<span class="pn"></span><span class="st"><i></i></span><span class="tri"></span>`;
        el.querySelector('.pn').textContent = p.name.toUpperCase();
        el.style.setProperty('--tc', p.team.def.kit.ui);
        this.el.labels.appendChild(el);
        this.labelEls.set(p, el);
      }
      el.className = 'plabel ' + kind;
      const pr = view.project(p.x, 2.2, p.z);
      el.style.transform = `translate(${pr.x.toFixed(1)}px, ${pr.y.toFixed(1)}px)`;
      el.style.display = pr.vis ? 'block' : 'none';
      el.querySelector('.st i').style.width = `${Math.round(p.stamina * 100)}%`;
      el.classList.toggle('sprinting', !!p.anim.sprint);
    }
  }

  powerBar(view) {
    const g = this.g;
    const t = g.teams.find((x) => x.human);
    const ch = t && t.charge;
    if (!ch || !t.cp || view.replay) { this.el.power.style.display = 'none'; return; }
    const p = t.cp;
    const pr = view.project(p.x, -0.1, p.z);
    this.el.power.style.display = 'block';
    this.el.power.style.transform = `translate(${pr.x.toFixed(1)}px, ${(pr.y + 10).toFixed(1)}px)`;
    this.el.powerFill.style.width = `${(ch.power * 70).toFixed(1)}px`;
    this.el.power.classList.toggle('hot', ch.btn === 'B' && ch.power > 0.86);
  }

  radar() {
    const g = this.g, x = this.rctx, c = this.el.radar;
    const W = c.width, H = c.height, pad = 6;
    const sx = (W - pad * 2) / (HL * 2), sz = (H - pad * 2) / (HW * 2);
    const X = (v) => pad + (v + HL) * sx, Z = (v) => pad + (v + HW) * sz;
    x.clearRect(0, 0, W, H);
    x.fillStyle = 'rgba(20,60,30,0.55)'; x.fillRect(0, 0, W, H);
    x.strokeStyle = 'rgba(255,255,255,0.55)'; x.lineWidth = 1;
    x.strokeRect(X(-HL), Z(-HW), HL * 2 * sx, HW * 2 * sz);
    x.beginPath(); x.moveTo(X(0), Z(-HW)); x.lineTo(X(0), Z(HW)); x.stroke();
    x.beginPath(); x.ellipse(X(0), Z(0), CIRCLE_R * sx, CIRCLE_R * sz, 0, 0, Math.PI * 2); x.stroke();
    x.strokeRect(X(-HL), Z(-BOX_HW), BOX_D * sx, BOX_HW * 2 * sz);
    x.strokeRect(X(HL - BOX_D), Z(-BOX_HW), BOX_D * sx, BOX_HW * 2 * sz);
    for (const t of g.teams) {
      for (const p of t.players) {
        x.fillStyle = t.def.kit.radar;
        x.beginPath(); x.arc(X(p.x), Z(p.z), t.human && t.cp === p ? 3.6 : 2.7, 0, Math.PI * 2); x.fill();
        if (t.human && t.cp === p) { x.strokeStyle = '#ffe14a'; x.lineWidth = 1.5; x.stroke(); }
      }
    }
    x.fillStyle = '#ffe14a';
    x.beginPath(); x.arc(X(g.ball.x), Z(g.ball.z), 2.2, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#000'; x.lineWidth = 0.8; x.stroke();
  }
}

export function statsTable(g) {
  const [h, a] = g.teams;
  const tot = h.stats.possT + a.stats.possT || 1;
  const pc = (s) => (s.passes ? Math.round(s.passesOk / s.passes * 100) + '%' : '-');
  const rows = [
    ['Possession', Math.round(h.stats.possT / tot * 100) + '%', Math.round(a.stats.possT / tot * 100) + '%'],
    ['Shots', h.stats.shots, a.stats.shots],
    ['On target', h.stats.onTarget, a.stats.onTarget],
    ['Pass accuracy', pc(h.stats), pc(a.stats)],
    ['Corners', h.stats.corners, a.stats.corners],
    ['Fouls', h.stats.fouls, a.stats.fouls],
    ['Offsides', h.stats.offsides, a.stats.offsides],
  ];
  const scorers = (i) => g.goals.filter((x) => x.team === i).map((x) => `${esc(x.name)}${x.og ? ' (o.g.)' : ''} ${Math.floor(x.clock / 60) + 1}'`).join('<br>');
  return `<div class="res"><span>${esc(h.def.name)}</span><b>${h.score} - ${a.score}</b><span>${esc(a.def.name)}</span></div>
  <div class="scorers"><div>${scorers(0)}</div><div></div><div>${scorers(1)}</div></div>
  <table class="stats">${rows.map((r) => `<tr><td>${r[1]}</td><th>${r[0]}</th><td>${r[2]}</td></tr>`).join('')}</table>`;
}

export function lineupHTML(g) {
  const col = (t) => t.players.map((p) => {
    const ovr = p.isGK ? p.raw.gk : Math.round((p.raw.pac + p.raw.sho + p.raw.pas + p.raw.dri + p.raw.def * 0.6 + p.raw.phy * 0.6) / 5.2);
    return `<li><span class="n">${p.num}</span><span class="r">${p.role}</span><span class="nm">${esc(p.name.toUpperCase())}</span><span class="o">${ovr}</span></li>`;
  }).join('');
  const [h, a] = g.teams;
  return `<div class="lu"><div class="luT" style="--tc:${h.def.kit.ui};--tc2:${h.def.kit.ui2}"><h3>${esc(h.def.name.toUpperCase())}</h3><p>4-2-3-1 · ${esc(h.def.coach)}</p><ol>${col(h)}</ol></div>
  <div class="vs">VS</div>
  <div class="luT" style="--tc:${a.def.kit.ui};--tc2:${a.def.kit.ui2}"><h3>${esc(a.def.name.toUpperCase())}</h3><p>4-2-3-1 · ${esc(a.def.coach)}</p><ol>${col(a)}</ol></div></div>`;
}
