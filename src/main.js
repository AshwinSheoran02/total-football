import { Game } from './game.js';
import { View } from './view/view.js';
import { Hud, statsTable, lineupHTML } from './hud.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { TouchPad, isTouchDevice, setupOrientation } from './touch.js';
import * as match from './match.js';
import { tapAction } from './human.js';

{
  const $ = (id) => document.getElementById(id);
  const KEY = 'total-football-settings';
  let settings = { team: 'bar', minutes: 6, difficulty: 'normal', replays: true, volume: 45, cam: 'close' };
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) settings = Object.assign(settings, s); } catch (e) { /* storage unavailable */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };

  const touch = isTouchDevice();
  const app = $('app');
  document.body.classList.toggle('touch', touch);
  const input = new Input();
  const sound = new Sound();
  sound.setVolume(settings.volume / 100);
  const view = new View($('c'), touch ? 'low' : 'high');
  const orient = setupOrientation(app, () => view.resize());
  const hud = new Hud();
  view.cam.preset = settings.cam;
  let game = null;
  let mode = 'menu';     // menu | lineup | play | pause | replay | half | full
  let last = performance.now();
  let pad = null;

  // --- attract mode behind the menu ---
  function demo() {
    game = new Game({ home: 'bar', away: 'rma', human: -1, minutes: 8, replays: false, autoContinue: true });
    view.setGame(game); hud.setGame(game);
  }

  // --- menu wiring ---
  function syncMenu() {
    for (const el of document.querySelectorAll('[data-k]')) el.classList.toggle('on', String(settings[el.dataset.k]) === el.dataset.v);
    for (const el of document.querySelectorAll('.vol')) { el.value = settings.volume; }
    for (const el of document.querySelectorAll('.volv')) el.textContent = settings.volume;
  }
  for (const el of document.querySelectorAll('[data-k]')) {
    el.addEventListener('click', () => {
      const k = el.dataset.k; let v = el.dataset.v;
      if (k === 'minutes') v = +v; if (k === 'replays') v = v === 'true';
      settings[k] = v; save(); syncMenu(); sound.init(); view.cam.preset = settings.cam;
    });
  }
  for (const el of document.querySelectorAll('.vol')) {
    el.addEventListener('input', () => { settings.volume = +el.value; sound.setVolume(settings.volume / 100); save(); syncMenu(); });
  }
  syncMenu();

  const SCREENS = ['menu', 'lineup', 'pause', 'result'];
  function show(id) {
    for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
    $('hud').classList.toggle('hidden', !(id === null || id === 'pause'));
    if (pad) pad.show(id === null);
    if (id) setTimeout(() => focusFirst(id), 30);
  }

  // --- keyboard / controller menu navigation ---
  const focusables = () => {
    const scr = SCREENS.map((s) => $(s)).find((el) => !el.classList.contains('hidden'));
    return scr ? [...scr.querySelectorAll('button, input[type=range]')].filter((b) => b.offsetParent !== null) : [];
  };
  function focusFirst(id) {
    if (touch) return;
    const big = $(id).querySelector('.big');
    (big || focusables()[0])?.focus({ preventScroll: false });
  }
  function navFocus(dir) {
    const list = focusables(); if (!list.length) return;
    const cur = document.activeElement && list.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) { list[0].focus(); return; }
    if (cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      cur.value = +cur.value + (dir === 'right' ? 5 : -5); cur.dispatchEvent(new Event('input')); return;
    }
    const r0 = cur.getBoundingClientRect(), c0 = [r0.left + r0.width / 2, r0.top + r0.height / 2];
    const want = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
    let best = null, bs = 1e9;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect(), c = [r.left + r.width / 2, r.top + r.height / 2];
      const dx = c[0] - c0[0], dy = c[1] - c0[1];
      const along = dx * want[0] + dy * want[1];
      if (along <= 4) continue;
      const across = Math.abs(dx * want[1]) + Math.abs(dy * want[0]);
      const sc = along + across * 2.2;
      if (sc < bs) { bs = sc; best = el; }
    }
    if (best) best.focus();
  }

  function newMatch() {
    sound.init(); orient.tryLock();
    const human = settings.team === 'bar' ? 0 : 1;
    game = new Game({ home: 'bar', away: 'rma', human, minutes: settings.minutes, difficulty: settings.difficulty, replays: settings.replays });
    game.input = input;
    view.setGame(game); hud.setGame(game);
    $('lineup').innerHTML = lineupHTML(game) + `<div class="go"><button id="goBtn" class="big">Kick off</button><span class="kb">Enter · A</span></div>`;
    $('goBtn').addEventListener('click', kickOff);
    show('lineup'); mode = 'lineup';
  }
  function kickOff() {
    input.block();
    show(null); mode = 'play';
    sound.event({ type: 'whistle', kind: 'short' });
    $('c').focus();
  }
  $('startBtn').addEventListener('click', newMatch);

  function pause() {
    if (mode !== 'play' && mode !== 'replay') return;
    mode = 'pause'; show('pause');
  }
  function resume() { input.block(); show(null); mode = view.replay ? 'replay' : 'play'; $('c').focus(); }
  $('resumeBtn').addEventListener('click', resume);
  $('restartBtn').addEventListener('click', newMatch);
  $('quitBtn').addEventListener('click', () => { view.replay = null; demo(); show('menu'); mode = 'menu'; });

  function showResult(full) {
    mode = full ? 'full' : 'half';
    $('result').innerHTML = `<h2>${full ? 'Full time' : 'Half time'}</h2>${statsTable(game)}
      <div class="go">${full ? '<button id="againBtn" class="big">Rematch</button><button id="menuBtn">Main menu</button>' : '<button id="secondBtn" class="big">Second half</button><span class="kb">Enter · A</span>'}</div>`;
    show('result');
    if (full) {
      $('againBtn').addEventListener('click', newMatch);
      $('menuBtn').addEventListener('click', () => { demo(); show('menu'); mode = 'menu'; });
    } else $('secondBtn').addEventListener('click', secondHalf);
  }
  function secondHalf() { match.startSecondHalf(game); input.block(); show(null); mode = 'play'; }

  function startReplay() {
    const ok = view.startReplay(game.goalTime - 5.2, game.goalTime + 1.8);
    if (ok) mode = 'replay'; else match.afterGoal(game);
  }
  function endReplay() { view.replay = null; if (game.state === 'replaywait' || game.state === 'goal') match.afterGoal(game); mode = 'play'; input.block(); }
  function skipGoal() {
    if (mode === 'replay') { endReplay(); return true; }
    if (mode === 'play' && game.skipGoal()) { input.block(); return true; }
    return false;
  }

  const MENU_MODES = new Set(['menu', 'lineup', 'pause', 'half', 'full']);
  input.onKey = (code) => {
    sound.init();
    if (code === 'KeyM') { sound.setMuted(!sound.muted); $('mute').textContent = sound.muted ? 'Sound off (M)' : 'Sound on (M)'; return; }
    if (code === 'Escape' || code === 'KeyP' || code === 'PadStart') {
      if (mode === 'play' || mode === 'replay') pause(); else if (mode === 'pause') resume();
      return;
    }
    if (MENU_MODES.has(mode)) {
      const nav = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PadUp: 'up', PadDown: 'down', PadLeft: 'left', PadRight: 'right' }[code];
      if (nav) { navFocus(nav); return; }
      if (code === 'Enter' || code === 'Space' || code === 'PadA') {
        const el = document.activeElement;
        if (el && el.tagName === 'BUTTON' && focusables().includes(el)) { el.click(); return; }
        if (mode === 'menu') newMatch(); else if (mode === 'lineup') kickOff(); else if (mode === 'half') secondHalf(); else if (mode === 'pause') resume(); else if (mode === 'full') newMatch();
        return;
      }
      if (code === 'PadB' && mode === 'pause') resume();
    }
  };
  // screen buttons also accept clicks while focus moves with the pad
  window.addEventListener('blur', () => { if (mode === 'play') pause(); });
  $('c').addEventListener('pointerdown', () => { sound.init(); $('c').focus(); });
  $('skipTag').addEventListener('pointerdown', (e) => { e.preventDefault(); skipGoal(); });

  if (touch) pad = new TouchPad($('touch'), input, app,
    () => { if (mode === 'play' || mode === 'replay') pause(); else if (mode === 'pause') resume(); },
    (cx, cy) => {
      if (mode === 'replay' || (mode === 'play' && (game.state === 'goal' || game.state === 'replaywait'))) { skipGoal(); return; }
      if (mode !== 'play') return;
      const w = view.screenToGround(cx, cy);
      if (w) tapAction(game, w.x, w.z);
    });

  // adaptive resolution: drop render scale if the machine can't hold ~45 fps
  let perfT = 0, perfN = 0, dpr = view.renderer.getPixelRatio();
  function adapt(dt) {
    perfT += dt; perfN++;
    if (perfT > 2.5) {
      const avg = perfT / perfN;
      if (avg > 0.024 && view.composer) view.dropPost();
      else if (avg > 0.024 && dpr > 1) { dpr = Math.max(1, dpr - 0.25); view.renderer.setPixelRatio(dpr); view.resize(); }
      perfT = 0; perfN = 0;
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.0005, (now - last) / 1000));
    last = now;
    input.poll();
    if (mode === 'play') adapt(dt);
    if (game) {
      // A skips the goal celebration and the replay
      if ((mode === 'play' && (game.state === 'goal' || game.state === 'replaywait') && game.goalT > 0.6) || mode === 'replay') {
        if (input.A.pressed) skipGoal();
      }
      if (mode === 'play' || mode === 'menu' || mode === 'lineup') {
        if (mode !== 'lineup') game.update(dt);
        for (const e of game.events) {
          if (mode === 'play') sound.event(e);
          if (e.type === 'goal') { view.crowdJump = 1; if (mode === 'play') setTimeout(() => hud.goalBanner(game), 900); }
        }
        if (mode === 'play') {
          if (game.state === 'replaywait') startReplay();
          else if (game.state === 'halftime') showResult(false);
          else if (game.state === 'fulltime') showResult(true);
        }
        if (mode === 'menu' && game.state === 'fulltime') demo();
      }
      if (mode === 'replay') {
        const done = view.updateReplay(dt);
        if (done) endReplay();
        view.updateCamera(dt, 'replay');
      } else {
        if (mode === 'play' || mode === 'menu' || mode === 'lineup') view.updateLive(dt);
        view.updateCamera(dt, 'live');
      }
      if (pad && mode === 'play') {
        const ht = game.teams.find((t) => t.human), b = game.ball;
        const carrier = b.owner || b.held;
        pad.setContext(!!(ht && carrier && carrier.team !== ht));
      }
      view.updateOverlays(dt);
      if (mode !== 'menu') hud.update(view, dt);
      sound.update(dt, game);
    }
    view.render();
    requestAnimationFrame(frame);
  }

  demo();
  show('menu');
  requestAnimationFrame(frame);
  window.__ft = { get game() { return game; }, get mode() { return mode; }, view, input, newMatch, kickOff };
}
