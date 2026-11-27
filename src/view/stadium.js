import * as THREE from 'three';
import { HL, HW, GOAL_HW, GOAL_H, GOAL_D, BOX_D, BOX_HW, SIX_D, SIX_HW, PEN_D, CIRCLE_R } from '../constants.js';

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Low evening sun from behind the main (camera-side) stand, off to the left:
// the stand's shadow lies across roughly half the pitch, the rest is in warm sunlight.
export const SUN = { elev: 0.5, az: -0.56 };   // radians: elevation, and horizontal angle off +z toward -x
export function sunDir() {
  const ce = Math.cos(SUN.elev);
  return new THREE.Vector3(Math.sin(SUN.az) * ce, Math.sin(SUN.elev), Math.cos(SUN.az) * ce).normalize();
}

export function buildStadium(scene, renderer, kits, quality = 'high') {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const R = rng(7);
  const shadowAll = (o, cast = true, recv = true) => { o.traverse((m) => { if (m.isMesh) { m.castShadow = cast; m.receiveShadow = recv; } }); return o; };

  // ---- sky dome: warm horizon to deep evening blue, glow toward the sun ----
  const sd = sunDir();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sunDir: { value: sd } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform vec3 sunDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ v += a*noise(p); p *= 2.03; a *= 0.5; } return v; }
      void main(){
        float h = clamp(vDir.y, -0.1, 1.0);
        vec3 horizon = vec3(1.0, 0.72, 0.46), mid = vec3(0.55, 0.62, 0.78), zen = vec3(0.16, 0.3, 0.58);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.18, h));
        c = mix(c, zen, smoothstep(0.18, 0.75, h));
        float s = max(dot(vDir, sunDir), 0.0);
        c += vec3(1.0, 0.62, 0.3) * pow(s, 8.0) * 0.55 + vec3(1.0, 0.85, 0.6) * pow(s, 200.0) * 2.0;
        vec2 cp = vDir.xz / max(vDir.y, 0.06) * 0.9;
        float n = fbm(cp + vec2(3.1, 1.7));
        float cl = smoothstep(0.52, 0.82, n) * smoothstep(0.02, 0.22, vDir.y);
        vec3 cloudCol = mix(vec3(0.92, 0.78, 0.72), vec3(1.0, 0.86, 0.66), pow(s, 2.0)) * (0.85 + 0.25 * n);
        c = mix(c, cloudCol, cl * 0.75);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  sky.renderOrder = -10;
  scene.add(sky);

  // ---- grass (125 x 90 m), mowing stripes along x ----
  const GW = 125, GD = 90;
  const grassTex = canvasTex(2048, 1474, (x, w, h) => {
    const sx = w / GW, sz = h / GD;
    x.fillStyle = '#3d8a33'; x.fillRect(0, 0, w, h);
    const stripe = 105 / 18;
    for (let i = -4; i < 24; i++) {
      const x0 = (-HL + i * stripe + GW / 2) * sx;
      x.fillStyle = i % 2 ? '#37802e' : '#4b9a3b';
      x.fillRect(x0, 0, stripe * sx + 1, h);
    }
    for (let i = 0; i < 110000; i++) {
      const a = R() * 0.07;
      x.fillStyle = R() < 0.5 ? `rgba(15,55,12,${a})` : `rgba(180,230,120,${a})`;
      x.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 2);
    }
    for (const s of [-1, 1]) {
      const cx = (s * (HL - 4) + GW / 2) * sx, cz = (GD / 2) * sz;
      const gr = x.createRadialGradient(cx, cz, 0, cx, cz, 7 * sx);
      gr.addColorStop(0, 'rgba(125,110,60,0.32)'); gr.addColorStop(1, 'rgba(125,110,60,0)');
      x.fillStyle = gr; x.fillRect(cx - 8 * sx, cz - 8 * sx, 16 * sx, 16 * sx);
    }
    x.fillStyle = 'rgba(0,0,0,0.07)';
    x.fillRect(0, 0, w, (GD / 2 - HW - 0.5) * sz); x.fillRect(0, (GD / 2 + HW + 0.5) * sz, w, h);
  });
  grassTex.anisotropy = maxAniso;
  // fine turf normal map
  const nrmTex = (() => {
    const N = 256, hgt = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) hgt[i] = R();
    for (let pass = 0; pass < 2; pass++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x; hgt[i] = (hgt[i] * 2 + hgt[y * N + (x + 1) % N] + hgt[((y + 1) % N) * N + x]) / 4;
    }
    const c = document.createElement('canvas'); c.width = N; c.height = N;
    const x = c.getContext('2d'), img = x.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let xx = 0; xx < N; xx++) {
      const h = (a, b) => hgt[((b + N) % N) * N + (a + N) % N];
      const dx = (h(xx + 1, y) - h(xx - 1, y)) * 3, dy = (h(xx, y + 1) - h(xx, y - 1)) * 3;
      const l = Math.hypot(dx, dy, 1), o = (y * N + xx) * 4;
      img.data[o] = (-dx / l * 0.5 + 0.5) * 255; img.data[o + 1] = (-dy / l * 0.5 + 0.5) * 255; img.data[o + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(GW / 1.6, GD / 1.6); t.anisotropy = maxAniso;
    return t;
  })();
  // mowing stripes catch the low sun differently: alternate roughness per stripe
  const roughTex = canvasTex(1250, 4, (x, w, h) => {
    const stripe = 105 / 18;
    x.fillStyle = 'rgb(0,235,0)'; x.fillRect(0, 0, w, h);
    for (let i = -4; i < 24; i++) {
      const x0 = (-HL + i * stripe + GW / 2) * (w / GW);
      x.fillStyle = i % 2 ? 'rgb(0,245,0)' : 'rgb(0,196,0)';
      x.fillRect(x0, 0, stripe * (w / GW) + 1, h);
    }
  }, false);
  const detailTex = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = 'rgb(128,128,128)'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i++) {   // short blade strokes, light and dark in balance
      const v = R() < 0.5 ? 70 + R() * 40 : 165 + R() * 60, px = R() * w, py = R() * h, len = 3 + R() * 7, a = (R() - 0.5) * 0.7;
      x.strokeStyle = `rgba(${v},${v},${v},0.55)`; x.lineWidth = 1 + R();
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.sin(a) * len * 0.4, py - len); x.stroke();
    }
  }, false);
  detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping; detailTex.anisotropy = maxAniso;
  const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, roughnessMap: roughTex, normalMap: nrmTex, normalScale: new THREE.Vector2(0.45, 0.45), metalness: 0 });
  grassMat.onBeforeCompile = (sh) => {
    sh.uniforms.tDetail = { value: detailTex };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tDetail;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float dDist = length(vViewPosition);
        float dFade = 1.0 - smoothstep(18.0, 75.0, dDist);
        vec2 dUv = vMapUv * vec2(${(GW / 0.8).toFixed(1)}, ${(GD / 0.8).toFixed(1)});
        float dA = texture2D(tDetail, dUv).g, dB = texture2D(tDetail, dUv * 0.37 + 0.21).g;
        diffuseColor.rgb *= mix(1.0, (dA * 0.6 + dB * 0.4) * 2.0, 0.55 * dFade);`);
  };
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(GW, GD), grassMat);
  grass.rotation.x = -Math.PI / 2; grass.receiveShadow = true;
  scene.add(grass);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), new THREE.MeshStandardMaterial({ color: '#2b3a2c', roughness: 1 }));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02; apron.receiveShadow = true; scene.add(apron);

  // ---- lines ----
  const pos = [], idx = [];
  const W = 0.12, Y = 0.008;
  const quad = (ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1, nx = -dz / L * W / 2, nz = dx / L * W / 2;
    const i = pos.length / 3;
    pos.push(ax + nx, Y, az + nz, bx + nx, Y, bz + nz, bx - nx, Y, bz - nz, ax - nx, Y, az - nz);
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const arc = (cx, cz, r, a0, a1, n = 48) => {
    for (let i = 0; i < n; i++) {
      const t0 = a0 + (a1 - a0) * i / n, t1 = a0 + (a1 - a0) * (i + 1) / n;
      quad(cx + Math.cos(t0) * r, cz + Math.sin(t0) * r, cx + Math.cos(t1) * r, cz + Math.sin(t1) * r);
    }
  };
  quad(-HL, -HW, HL, -HW); quad(-HL, HW, HL, HW); quad(-HL, -HW, -HL, HW); quad(HL, -HW, HL, HW); quad(0, -HW, 0, HW);
  arc(0, 0, CIRCLE_R, 0, Math.PI * 2, 96); arc(0, 0, 0.12, 0, Math.PI * 2, 10); arc(0, 0, 0.06, 0, Math.PI * 2, 8);
  for (const s of [-1, 1]) {
    const gx = s * HL;
    quad(gx, -BOX_HW, gx - s * BOX_D, -BOX_HW); quad(gx, BOX_HW, gx - s * BOX_D, BOX_HW); quad(gx - s * BOX_D, -BOX_HW, gx - s * BOX_D, BOX_HW);
    quad(gx, -SIX_HW, gx - s * SIX_D, -SIX_HW); quad(gx, SIX_HW, gx - s * SIX_D, SIX_HW); quad(gx - s * SIX_D, -SIX_HW, gx - s * SIX_D, SIX_HW);
    const px = gx - s * PEN_D;
    arc(px, 0, 0.1, 0, Math.PI * 2, 10); arc(px, 0, 0.05, 0, Math.PI * 2, 8);
    const a = Math.acos((BOX_D - PEN_D) / CIRCLE_R);
    if (s > 0) arc(px, 0, CIRCLE_R, Math.PI - a, Math.PI + a, 40); else arc(px, 0, CIRCLE_R, -a, a, 40);
    for (const zs of [-1, 1]) {
      arc(gx, zs * HW, 1, s > 0 ? (zs > 0 ? Math.PI : Math.PI / 2) : (zs > 0 ? 3 * Math.PI / 2 : 0), s > 0 ? (zs > 0 ? 1.5 * Math.PI : Math.PI) : (zs > 0 ? 2 * Math.PI : Math.PI / 2), 10);
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); lg.setIndex(idx); lg.computeVertexNormals();
  const nrm = lg.attributes.normal; for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
  const lines = new THREE.Mesh(lg, new THREE.MeshStandardMaterial({ color: '#eef3ea', roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  lines.receiveShadow = true;
  scene.add(lines);

  // ---- goals ----
  const white = new THREE.MeshStandardMaterial({ color: '#f7f7f7', roughness: 0.4, metalness: 0.1 });
  const postG = new THREE.CylinderGeometry(0.06, 0.06, GOAL_H, 14);
  const barG = new THREE.CylinderGeometry(0.06, 0.06, GOAL_HW * 2 + 0.12, 14);
  const thinG = new THREE.CylinderGeometry(0.025, 0.025, 1, 6);
  const netTex = canvasTex(64, 64, (x, w, h) => {
    x.clearRect(0, 0, w, h); x.strokeStyle = 'rgba(255,255,255,0.95)'; x.lineWidth = 3;
    x.beginPath(); x.moveTo(0, 0); x.lineTo(w, h); x.moveTo(w, 0); x.lineTo(0, h); x.stroke();
  });
  netTex.wrapS = netTex.wrapT = THREE.RepeatWrapping;
  const netMat = (rx, ry) => { const t = netTex.clone(); t.needsUpdate = true; t.repeat.set(rx, ry); return new THREE.MeshStandardMaterial({ map: t, transparent: false, alphaTest: 0.35, side: THREE.DoubleSide, color: '#e6ecef', roughness: 0.9 }); };
  for (const s of [-1, 1]) {
    const gx = s * HL;
    const goal = new THREE.Group();
    for (const zs of [-1, 1]) { const p = new THREE.Mesh(postG, white); p.position.set(gx + s * 0.06, GOAL_H / 2, zs * (GOAL_HW + 0.06)); goal.add(p); }
    const bar = new THREE.Mesh(barG, white); bar.rotation.x = Math.PI / 2; bar.position.set(gx + s * 0.06, GOAL_H + 0.06, 0); goal.add(bar);
    const backH = 1.9, backX = gx + s * GOAL_D;
    for (const zs of [-1, 1]) {
      const v = new THREE.Mesh(thinG, white); v.scale.y = backH; v.position.set(backX, backH / 2, zs * GOAL_HW); goal.add(v);
      const tp = new THREE.Mesh(thinG, white); const L = Math.hypot(GOAL_D, GOAL_H - backH); tp.scale.y = L;
      tp.position.set(gx + s * GOAL_D / 2, (GOAL_H + backH) / 2, zs * GOAL_HW); tp.rotation.z = (s > 0 ? -1 : 1) * (Math.PI / 2 - Math.atan2(GOAL_H - backH, GOAL_D)); goal.add(tp);
    }
    const back = new THREE.Mesh(new THREE.PlaneGeometry(GOAL_HW * 2, backH), netMat(30, 8)); back.rotation.y = Math.PI / 2; back.position.set(backX, backH / 2, 0); goal.add(back);
    for (const zs of [-1, 1]) {
      const shp = new THREE.Shape(); shp.moveTo(0, 0); shp.lineTo(GOAL_D, 0); shp.lineTo(GOAL_D, backH); shp.lineTo(0, GOAL_H); shp.lineTo(0, 0);
      const sg = new THREE.ShapeGeometry(shp);
      const uv = sg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.5, uv.getY(i) * 0.5);
      const side = new THREE.Mesh(sg, netMat(5, 5)); side.position.set(gx, 0, zs * GOAL_HW); side.scale.x = s; goal.add(side);
    }
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(Math.hypot(GOAL_D, GOAL_H - backH), GOAL_HW * 2), netMat(8, 30));
    roof.rotation.order = 'YXZ'; roof.rotation.x = -Math.PI / 2; roof.rotation.y = -s * Math.atan2(GOAL_H - backH, GOAL_D); roof.position.set(gx + s * GOAL_D / 2, (GOAL_H + backH) / 2, 0);
    goal.add(roof);
    shadowAll(goal, true, true);
    scene.add(goal);
  }

  // ---- corner flags ----
  const flagPole = new THREE.CylinderGeometry(0.02, 0.02, 1.6, 6);
  const flagG = new THREE.PlaneGeometry(0.45, 0.32);
  const flagTex = canvasTex(64, 46, (x) => { x.fillStyle = '#f2d530'; x.fillRect(0, 0, 64, 46); x.fillStyle = '#d33a2c'; x.beginPath(); x.moveTo(0, 0); x.lineTo(64, 46); x.lineTo(0, 46); x.fill(); });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = new THREE.Mesh(flagPole, new THREE.MeshStandardMaterial({ color: '#f0f0f0' })); p.position.set(sx * HL, 0.8, sz * HW); p.castShadow = true; scene.add(p);
    const f = new THREE.Mesh(flagG, new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide })); f.position.set(sx * HL + 0.22, 1.42, sz * HW); f.castShadow = true; scene.add(f);
  }

  // ---- LED advertising boards (invented text only) ----
  const ads = ['TOTAL FOOTBALL', 'NIGHT FOOTBALL', 'PLAY FAIR', 'GOLDEN HOUR', 'BROWSER LEAGUE', 'RESPECT', 'GOAL LINE', 'MATCHDAY'];
  const adCols = [['#0d1f4a', '#ffffff'], ['#f2f2f2', '#0d1f4a'], ['#b0123f', '#ffffff'], ['#101010', '#f3c94a'], ['#0f6b3c', '#ffffff'], ['#1c4aa8', '#ffffff']];
  const boardTex = canvasTex(2048, 64, (x, w, h) => {
    const n = 8, bw = w / n;
    for (let i = 0; i < n; i++) {
      const [bg, fg] = adCols[i % adCols.length];
      x.fillStyle = bg; x.fillRect(i * bw, 0, bw, h);
      x.fillStyle = fg; x.font = '800 38px "Barlow Condensed", "Arial Narrow", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(ads[i % ads.length], i * bw + bw / 2, h / 2 + 2, bw - 26);
    }
  });
  boardTex.wrapS = THREE.RepeatWrapping; boardTex.anisotropy = maxAniso;
  const boardBack = new THREE.MeshStandardMaterial({ color: '#1b1b1f', roughness: 0.8 });
  const boardTexs = [];
  const board = (len, x, z, ry) => {
    const g = new THREE.BoxGeometry(len, 0.9, 0.12);
    const t = boardTex.clone(); t.needsUpdate = true; t.repeat.set(len / 40, 1); t.wrapS = THREE.RepeatWrapping;
    boardTexs.push(t);
    const face = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.5 });
    const m = new THREE.Mesh(g, [boardBack, boardBack, boardBack, boardBack, face, boardBack]);
    m.position.set(x, 0.45, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
  };
  const BZ = HW + 4.5, BX = HL + 5;
  board(118, 0, -BZ, 0); board(118, 0, BZ, Math.PI);
  for (const s of [-1, 1]) { board(30, s * BX, -22, -s * Math.PI / 2); board(30, s * BX, 22, -s * Math.PI / 2); }

  // ---- crowd / stands ----
  const crowdTex = canvasTex(1024, 512, (x, w, h) => {
    x.fillStyle = '#2a2d36'; x.fillRect(0, 0, w, h);
    const rows = 22, rh = h / rows;
    const shirts = [kits[0].shirt, kits[0].shirt2, kits[1].shirt, '#e8e8e8', '#2a2a2a', '#c62828', '#1b4fa0', '#f0c040', '#3a3a46', '#8a1538', '#ffffff', '#5b7fb8'];
    const skins = ['#f0c8a8', '#d9a57e', '#b47b54', '#7b4e31'];
    for (let r = 0; r < rows; r++) {
      const y = r * rh;
      x.fillStyle = r % 2 ? '#353945' : '#2f333e'; x.fillRect(0, y, w, rh);
      x.fillStyle = '#1b1d24'; x.fillRect(0, y + rh - 3, w, 3);
      for (let i = 0; i < 110; i++) {
        if (R() < 0.05) continue;
        const cx = i * (w / 110) + (R() - 0.5) * 3, top = y + 4 + R() * 3;
        x.fillStyle = shirts[(R() * shirts.length) | 0];
        x.fillRect(cx - 3.5, top + 6, 7, rh - 10);
        x.fillStyle = skins[(R() * skins.length) | 0];
        x.beginPath(); x.arc(cx, top + 3.5, 3, 0, Math.PI * 2); x.fill();
      }
    }
  });
  crowdTex.wrapS = crowdTex.wrapT = THREE.RepeatWrapping; crowdTex.anisotropy = maxAniso;
  const crowdMats = [];
  const crowdU = { uTime: { value: 0 }, uJump: { value: 0 } };
  const concrete = new THREE.MeshStandardMaterial({ color: '#59606c', roughness: 0.95 });
  // stepped terrace: each row is a riser + tread, textured with one row of fans
  const steps = (len, depth, rise, rows, rep) => {
    const pos = [], nor = [], uv = [], idx = [];
    const dz = depth / rows, dy = rise / rows;
    const quad = (a, b, c, d, n, v0, v1) => {
      const i = pos.length / 3;
      pos.push(...a, ...b, ...c, ...d); for (let k = 0; k < 4; k++) nor.push(...n);
      uv.push(0, v0, rep, v0, rep, v1, 0, v1);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    const L = len / 2;
    for (let i = 0; i < rows; i++) {
      const z0 = -i * dz, z1 = -(i + 1) * dz, y0 = i * dy, y1 = (i + 1) * dy;
      const v0 = i / 22, vm = (i + 0.62) / 22, v1 = (i + 1) / 22;
      quad([-L, y0, z0], [L, y0, z0], [L, y1, z0], [-L, y1, z0], [0, 0, 1], v0, vm);      // riser
      quad([-L, y1, z0], [L, y1, z0], [L, y1, z1], [-L, y1, z1], [0, 1, 0], vm, v1);      // tread
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };
  const crowdMat = new THREE.MeshStandardMaterial({ map: crowdTex, color: '#d9dce4', roughness: 1, shadowSide: THREE.DoubleSide, side: THREE.DoubleSide });
  crowdMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = crowdU.uTime; sh.uniforms.uJump = crowdU.uJump;
    sh.fragmentShader = 'uniform float uTime; uniform float uJump;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
      vec2 cuv = vMapUv;
      vec2 cell = floor(cuv * vec2(110.0, 22.0));
      float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
      float act = step(0.35, h);
      cuv.y += act * (0.0018 + uJump * 0.016) * max(0.0, sin(uTime * (2.5 + h * 5.0) + h * 6.283));
      cuv.x += act * 0.0012 * sin(uTime * (1.3 + h) + h * 9.0);
      vec4 sampledDiffuseColor = texture2D(map, cuv);
      diffuseColor *= sampledDiffuseColor;`);
  };
  crowdMats.push(crowdMat);
  const tier = (len, depth, rise, cx, cz, y0, ry, rep) => {
    const rows = Math.max(6, Math.round(depth / 1.05));
    const m = new THREE.Mesh(steps(len, depth, rise, rows, rep), crowdMat);
    const grp = new THREE.Group(); grp.position.set(cx, y0, cz); grp.rotation.y = ry;
    grp.add(m);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, y0 + 0.6), concrete);
    wall.position.set(0, -y0 / 2 + 0.3, 0.01); grp.add(wall);
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(len, rise + y0), concrete);
    backWall.position.set(0, (rise - y0) / 2, -depth); grp.add(backWall);
    // aisle railings every so often
    const railMat = new THREE.MeshStandardMaterial({ color: '#7d848f', roughness: 0.5, metalness: 0.5 });
    for (let x = -len / 2 + 12; x < len / 2; x += 18) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, Math.hypot(depth, rise)), railMat);
      r.position.set(x, rise / 2 + 0.9, -depth / 2); r.rotation.x = Math.atan2(rise, depth); grp.add(r);
    }
    shadowAll(grp, true, true);
    scene.add(grp);
    return grp;
  };
  const roofMat = new THREE.MeshStandardMaterial({ color: '#2a2f3a', roughness: 0.9, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  for (const s of [-1, 1]) {
    const ry = s < 0 ? 0 : Math.PI;
    tier(150, 24, 16, 0, s * (HW + 6.5), 1.1, ry, 7);
    tier(150, 18, 13, 0, s * (HW + 32), 18.5, ry, 7);
    const fas = new THREE.Mesh(new THREE.BoxGeometry(150, 2.2, 0.6), new THREE.MeshStandardMaterial({ color: '#1a1f29', roughness: 0.7 }));
    fas.position.set(0, 17.4, s * (HW + 30.4)); fas.rotation.y = ry; fas.castShadow = true; fas.receiveShadow = true; scene.add(fas);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(156, 0.8, 36), roofMat);
    roof.position.set(0, 35, s * (HW + 37)); roof.rotation.x = s * -0.08; roof.castShadow = true; roof.receiveShadow = true; scene.add(roof);
  }
  for (const s of [-1, 1]) {
    const ry = s < 0 ? Math.PI / 2 : -Math.PI / 2;
    tier(100, 24, 16, s * (HL + 7.5), 0, 1.1, ry, 5);
    tier(100, 18, 13, s * (HL + 33), 0, 18.5, ry, 5);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(36, 0.8, 104), roofMat);
    roof.position.set(s * (HL + 39), 35, 0); roof.castShadow = true; roof.receiveShadow = true; scene.add(roof);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tier(40, 34, 30, sx * (HL + 22), sz * (HW + 22), 1.1, Math.atan2(-sx, -sz), 2);

  // ---- dugouts (far side) ----
  const dugMat = new THREE.MeshStandardMaterial({ color: '#20242d', roughness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: '#9fb4c8', roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.35 });
  const seatMat = new THREE.MeshStandardMaterial({ color: '#2b5aa8', roughness: 0.6 });
  for (const s of [-1, 1]) {
    const d = new THREE.Group(); d.position.set(s * 11, 0, -HW - 3.2);
    const back = new THREE.Mesh(new THREE.BoxGeometry(8, 2.1, 0.12), dugMat); back.position.set(0, 1.05, -0.9); d.add(back);
    for (const e of [-1, 1]) { const side = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.1, 1.8), glass); side.position.set(e * 4, 1.05, 0); d.add(side); }
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 8, 18, 1, true, -Math.PI / 2, Math.PI / 2), glass); roof.rotation.z = Math.PI / 2; roof.position.set(0, 0.25, -0.9); d.add(roof);
    for (let i = 0; i < 7; i++) { const seat = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.5), seatMat); seat.position.set(-3.3 + i * 1.1, 0.48, -0.55); d.add(seat); }
    shadowAll(d, true, true);
    scene.add(d);
    const area = new THREE.Mesh(new THREE.PlaneGeometry(10, 0.08), new THREE.MeshStandardMaterial({ color: '#eef3ea' })); area.rotation.x = -Math.PI / 2; area.position.set(s * 11, 0.01, -HW - 1.0); scene.add(area);
  }

  // ---- floodlights: already switched on but faint against the evening sun ----
  const glowTex = canvasTex(128, 128, (x, w, h) => {
    const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,245,1)'); gr.addColorStop(0.18, 'rgba(255,250,230,0.7)'); gr.addColorStop(0.5, 'rgba(255,240,210,0.12)'); gr.addColorStop(1, 'rgba(255,240,210,0)');
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
  });
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: '#fff4dc', transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const stripMat = new THREE.MeshBasicMaterial({ color: '#fff8e2' });
  for (const s of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(120, 0.45, 0.45), stripMat); strip.position.set(0, 33.6, s * (HW + 21.5)); scene.add(strip);
    for (let i = -5; i <= 5; i++) { const sp = new THREE.Sprite(glowMat); sp.position.set(i * 11, 33.6, s * (HW + 21)); sp.scale.set(10, 10, 1); scene.add(sp); }
  }

  // ---- lights ----
  const hemi = new THREE.HemisphereLight('#c3d5f4', '#6e7f50', 2.35);   // cool skylight fills the shaded half
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffd08c', 2.65);
  sun.position.copy(sd.clone().multiplyScalar(240));
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  const ms = quality === 'low' ? 2048 : 4096;
  sun.shadow.mapSize.set(ms, ms);
  const sc = sun.shadow.camera;
  sc.left = -105; sc.right = 105; sc.top = 105; sc.bottom = -105; sc.near = 20; sc.far = 520;
  sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2.5;
  scene.add(sun); scene.add(sun.target);
  const bounce = new THREE.DirectionalLight('#ffe0b0', 0.4); bounce.position.set(-sd.x * 100, 40, -sd.z * 100); scene.add(bounce);
  for (const z of [-1, 1]) {   // floodlight banks on both long sides (no shadows, just lift)
    const fl = new THREE.DirectionalLight('#f4f1ff', 0.42); fl.position.set(0, 60, z * 70); scene.add(fl);
  }
  // ---- sun shafts: faint beams of warm light through the evening haze ----
  if (quality !== 'low') {
    const shaftGeo = new THREE.PlaneGeometry(2, 1, 1, 12); shaftGeo.translate(0, 0.5, 0);
    const R2 = rng(91);
    for (let i = 0; i < 9; i++) {
      const px = -48 + i * 12 + (R2() - 0.5) * 6, pz = -30 + R2() * 22;
      const len = 95 + R2() * 25;
      const m = new THREE.Mesh(shaftGeo, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        uniforms: { uO: { value: new THREE.Vector3(px, 0, pz).addScaledVector(sd, len) }, uD: { value: sd.clone().negate() }, uL: { value: len }, uW: { value: 2.2 + R2() * 4 }, uA: { value: 0.035 + R2() * 0.04 } },
        vertexShader: `uniform vec3 uO, uD; uniform float uL, uW; varying vec2 vS;
          void main(){ vec3 p = uO + uD * (position.y * uL); vec3 side = normalize(cross(uD, normalize(cameraPosition - p)));
            p += side * position.x * uW; vS = position.xy; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
        fragmentShader: `uniform float uA; varying vec2 vS;
          void main(){ float a = 1.0 - abs(vS.x); a *= a; a *= smoothstep(0.08, 0.3, vS.y) * (1.0 - smoothstep(0.55, 0.92, vS.y));
            gl_FragColor = vec4(vec3(1.0, 0.82, 0.55), a * uA); }`,
      }));
      m.frustumCulled = false; m.renderOrder = 5; scene.add(m);
    }
  }
  scene.fog = new THREE.Fog('#c7c3c0', 200, 520);
  scene.background = new THREE.Color('#9fb0c8');

  return { crowdMats, crowdU, boardTexs, sun, sky };
}

// Soft contact shadow so feet stay grounded in the shaded half
export function contactTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function ballTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#f7f7f4'; x.fillRect(0, 0, 512, 256);
  const t = (1 + Math.sqrt(5)) / 2;
  const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  x.fillStyle = '#16181c';
  for (const p of v) {
    const l = Math.hypot(...p); const lat = Math.asin(p[1] / l), lon = Math.atan2(p[2], p[0]);
    const u = (lon / (2 * Math.PI) + 0.5) * 512, vv = (0.5 - lat / Math.PI) * 256;
    const r = 26, sx = 1 / Math.max(0.25, Math.cos(lat));
    for (const off of [-512, 0, 512]) {
      x.beginPath();
      for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2 - Math.PI / 2; const px = u + off + Math.cos(a) * r * sx, py = vv + Math.sin(a) * r; k ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.closePath(); x.fill();
    }
  }
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
  return tx;
}
