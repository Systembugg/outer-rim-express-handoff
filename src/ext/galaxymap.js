import * as THREE from 'three';
import { WORLDS } from '../config.js';
import {
  GRID_TO_LY,
  MAP_RADIUS,
  distKm,
  fold,
  formatDistKm,
  formatEta,
  placeWorld,
} from './universe.js';

/**
 * Outer Rim Star Wars Galaxy Map (2,001+ worlds) + live twinkling 3D waypoint beacon.
 * Shares exact Float64 coordinates with universe.js & galaxy3d.js (single source of truth).
 * Includes a "System" tab to target any planet or moon inside your current star system.
 */

const VIEW_SPAN = 2 * MAP_RADIUS + 2;
const TAU = Math.PI * 2;
const DEFAULT_VIEW = { x: 0, y: 0.5, zoom: 1 };

const FEATURED = [
  'Coruscant', 'Tatooine', 'Hoth', 'Naboo', 'Mustafar', 'Endor', 'Kamino',
  'Death Star', 'Yavin 4', 'Bespin', 'Kashyyyk', 'Mandalore', 'Scarif',
  'Exegol', 'Alderaan', 'Jakku', 'Dagobah', 'Dantooine', 'Yavin', 'Geonosis', 'Corellia',
];

const REGION_LABELS = [
  ['CORE', 0, -2.15],
  ['OUTER RIM', 0.5, -8.7],
  ['UNKNOWN REGIONS', -6.9, -1.6],
  ['MID RIM', -3.2, 4.15],
  ['HUTT SPACE', 7.4, 1.45],
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Pre-render Outer Rim's 4-arm barred spiral backdrop once into an offscreen canvas
let _backdrop = null;
function getBackdrop() {
  if (_backdrop) return _backdrop;
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const img = g.createImageData(size, size);
  const d = img.data;
  const armPhases = [24, 204, 119, 307].map(a => (a * Math.PI) / 180);
  const pitch = (19.7 * Math.PI) / 180;
  const kTan = 1 / Math.tan(pitch);
  const barAngle = (24 * Math.PI) / 180;
  const ca = Math.cos(barAngle), sa = Math.sin(barAngle);
  let seed = 0x54f621af;
  const rng = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const tone = v => Math.round((269 * v) / (1 + v));

  for (let py = 0; py < size; py++) {
    const ny = (2 * py + 1) / size - 1;
    const gy = ny * MAP_RADIUS;
    for (let px = 0; px < size; px++) {
      const nx = (2 * px + 1) / size - 1;
      const gx = nx * MAP_RADIUS;
      const rNorm = Math.hypot(nx, ny);
      if (rNorm >= 1) continue;
      const gr = rNorm * MAP_RADIUS;
      const theta = Math.atan2(gy, gx);

      const bulge = 2.15 * Math.exp(-11.4 * rNorm) + 4.1 * Math.exp(-41 * rNorm);
      const bx = gx * ca + gy * sa;
      const by = -gx * sa + gy * ca;
      const bar = Math.exp(-(bx * bx) / (2 * 1.45 * 1.45) - (by * by) / (2 * 0.42 * 0.42)) * 0.72;
      let arm = 0, dust = 0;
      if (gr > 0.9) {
        const logR = Math.log(gr / 1.77);
        const fade = clamp((gr - 0.9) / 1.4, 0, 1) * clamp((11.9 - gr) / 2.2, 0, 1);
        for (let i = 0; i < armPhases.length; i++) {
          const isMain = i < 2;
          let diff = theta - (armPhases[i] + kTan * logR);
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          const w = isMain ? 0.24 : 0.19;
          arm += Math.exp(-(diff * diff) / (2 * w * w)) * (isMain ? 0.62 : 0.36) * fade;
          const dd = diff + 0.14;
          dust += Math.exp(-(dd * dd) / (2 * 0.09 * 0.09)) * (isMain ? 0.42 : 0.25) * fade;
        }
      }
      const n1 = Math.sin(gx * 1.7 + gy * 1.3) * Math.cos(gx * 0.9 - gy * 1.9);
      const n2 = Math.sin(gx * 3.8 - gy * 3.1) * 0.5 + 0.5;
      const clump = 0.78 + 0.22 * n1 * n2;
      const absDust = 1 - clamp(dust * (0.65 + 0.55 * n2), 0, 0.75);
      const disk = (0.055 * (1 - rNorm) + arm * 0.48) * clump * absDust;
      const young = arm * 0.72 * clump * absDust;
      const warm = (bulge + bar + disk * 0.45) * absDust * (0.9 + 0.2 * rng());
      const sp = rng();
      const spark = sp > 0.96 ? (sp - 0.96) * 28 * (0.08 + warm + young) : 0;

      const idx = 4 * (py * size + px);
      const edge = clamp((1 - rNorm) * 12, 0, 1);
      d[idx] = tone(0.24 * young + 1.05 * warm + 0.85 * spark);
      d[idx + 1] = tone(0.56 * young + 0.88 * warm + 0.92 * spark);
      d[idx + 2] = tone(1.38 * young + 0.66 * warm + 1.0 * spark);
      d[idx + 3] = Math.round(255 * edge);
    }
  }
  g.putImageData(img, 0, 0);
  _backdrop = cv;
  return cv;
}

export class GalaxyMap {
  constructor(ctx) {
    this.ctx = ctx;
    this.worlds = [];
    this.current = null;
    this.open = false;
    this.tab = 'galaxy'; // 'galaxy' | 'system'
    this.selected = null;
    this.hovered = null;
    this.course = null; // { name, posKm, radiusKm, world?, body?, arrived }
    this.view = { ...DEFAULT_VIEW };
    this._hitLabels = [];
    this._drag = null;
    this._dragged = false;
    this._v = new THREE.Vector3();
    this._buildDOM();
    this._loadWorlds();
  }

  _buildDOM() {
    const st = document.createElement('style');
    st.textContent = `
      #gmap { position:fixed; inset:0; z-index:40; background:rgba(3,7,15,0.95); backdrop-filter:blur(12px);
        display:none; grid-template-columns:320px 1fr; color:#e6f0ff; font-family:Jost,system-ui,sans-serif; }
      #gmap.on { display:grid; }
      @media (max-width:760px) { #gmap { grid-template-columns:1fr; grid-template-rows:1fr 290px; } #gmap .gm-panel { order:2; } }
      #gmap .gm-panel { display:flex; flex-direction:column; gap:10px; padding:18px; border-right:1px solid rgba(142,188,252,0.14); background:rgba(4,10,22,0.9); min-height:0; }
      #gmap .gm-head small { color:#7ea5cf; font-size:11px; letter-spacing:.08em; text-transform:uppercase; }
      #gmap .gm-head h2 { margin:2px 0 0; font-family:Marcellus,serif; font-weight:400; font-size:25px; color:#f4f8ff; }
      #gmap .gm-tabs { display:flex; gap:6px; }
      #gmap .gm-tabs button { flex:1; cursor:pointer; border-radius:8px; border:1px solid rgba(142,188,252,0.2);
        background:rgba(142,188,252,0.06); color:#9fb8d8; padding:6px 10px; font-size:12.5px; }
      #gmap .gm-tabs button.on { background:rgba(114,241,255,0.16); border-color:#72f1ff; color:#fff; font-weight:600; }
      #gmap .gm-search { width:100%; background:rgba(142,188,252,0.08); border:1px solid rgba(142,188,252,0.22);
        color:#fff; padding:8px 12px; border-radius:9px; font-size:14px; outline:none; box-sizing:border-box; }
      #gmap .gm-search:focus { border-color:#72f1ff; }
      #gmap .gm-card { background:rgba(10,22,40,0.8); border:1px solid rgba(142,188,252,0.2); border-radius:11px; padding:12px; display:flex; flex-direction:column; gap:5px; }
      #gmap .gm-card small { color:#72f1ff; font-size:11px; letter-spacing:.06em; text-transform:uppercase; }
      #gmap .gm-card h3 { margin:0; font-family:Marcellus,serif; font-size:20px; font-weight:400; color:#ffd495; }
      #gmap .gm-meta { color:#9fb8d8; font-size:12px; line-height:1.4; }
      #gmap .gm-btns { display:flex; gap:7px; margin-top:6px; flex-wrap:wrap; }
      #gmap .gm-btns button, #gmap .gm-tool { cursor:pointer; border-radius:8px; border:1px solid rgba(142,188,252,0.25);
        background:rgba(142,188,252,0.1); color:#eaf3ff; padding:7px 13px; font-size:12.5px; transition:.14s; }
      #gmap .gm-btns button.primary { background:#ffd495; color:#120d05; border-color:#ffd495; font-weight:600; }
      #gmap .gm-btns button:disabled { opacity:.4; cursor:default; }
      #gmap .gm-list { flex:1; overflow:auto; display:flex; flex-direction:column; gap:3px; min-height:0; padding-right:2px; }
      #gmap .gm-row { text-align:left; background:transparent; border:1px solid transparent; color:#dce8f8;
        padding:7px 9px; border-radius:8px; cursor:pointer; display:flex; justify-content:space-between; align-items:center; gap:8px; }
      #gmap .gm-row:hover { background:rgba(114,241,255,0.08); }
      #gmap .gm-row.on { background:rgba(255,212,149,0.14); border-color:rgba(255,212,149,0.45); }
      #gmap .gm-row b { font-size:13px; font-weight:500; display:block; }
      #gmap .gm-row em { font-size:11px; color:#8ba6c7; font-style:normal; }
      #gmap .gm-row code { font-size:11px; color:#7ea5cf; font-family:monospace; }
      #gmap .gm-plot { position:relative; overflow:hidden; background:#030710; min-height:0; }
      #gmap canvas { display:block; width:100%; height:100%; cursor:grab; touch-action:none; }
      #gmap .gm-tools { position:absolute; top:16px; right:16px; display:flex; flex-direction:column; gap:6px; }
      #gmap .gm-tool { width:36px; height:36px; padding:0; display:grid; place-items:center; font-size:15px; background:rgba(4,12,26,0.82); }
      #gmap .gm-close { position:absolute; bottom:16px; right:16px; cursor:pointer; border-radius:999px;
        border:1px solid rgba(142,188,252,0.3); background:rgba(4,12,26,0.85); color:#fff; padding:8px 18px; font-size:13px; }
      #gmap .gm-hint { position:absolute; bottom:18px; left:18px; color:#7ea5cf; font-size:11.5px; pointer-events:none; text-shadow:0 1px 6px #000; }
      #nav-beacon { position:fixed; top:0; left:0; z-index:12; pointer-events:none; display:none;
        transform:translate(-50%,-50%); text-align:center; }
      #nav-beacon.on { display:flex; flex-direction:column; align-items:center; gap:5px; }
      #nav-beacon .nb-star { width:18px; height:18px; position:relative; }
      #nav-beacon .nb-star::before, #nav-beacon .nb-star::after {
        content:''; position:absolute; inset:0; background:#ffe19c;
        clip-path:polygon(50% 0%,60% 40%,100% 50%,60% 60%,50% 100%,40% 60%,0% 50%,40% 40%);
        box-shadow:0 0 18px #ffd175; animation:nbTwinkle 1.35s ease-in-out infinite;
      }
      #nav-beacon .nb-star::after { transform:rotate(45deg) scale(.62); background:#8fd8ff; animation-delay:.4s; }
      #nav-beacon .nb-ring { width:34px; height:34px; border:1.5px solid rgba(255,225,156,.65); border-radius:50%;
        position:absolute; top:-8px; left:-8px; animation:nbPulse 1.8s ease-out infinite; }
      #nav-beacon .nb-label { font-family:Jost,sans-serif; font-size:12px; letter-spacing:.03em; color:#fff5de;
        background:rgba(4,10,22,.82); padding:3px 10px; border-radius:999px; border:1px solid rgba(255,225,156,.42);
        white-space:nowrap; text-shadow:0 1px 6px #000; font-variant-numeric:tabular-nums; }
      @keyframes nbTwinkle { 0%,100%{transform:scale(.85);opacity:.8} 50%{transform:scale(1.22);opacity:1} }
      @keyframes nbPulse { 0%{transform:scale(.7);opacity:.85} 100%{transform:scale(1.9);opacity:0} }
    `;
    document.head.appendChild(st);

    const root = (this.root = document.createElement('div'));
    root.id = 'gmap';
    root.innerHTML = `
      <aside class="gm-panel">
        <div class="gm-head">
          <small id="gm-count">Outer Rim · Loading…</small>
          <h2>Navigation</h2>
        </div>
        <div class="gm-tabs">
          <button id="gm-tab-gal" class="on">Galaxy (2,000+)</button>
          <button id="gm-tab-sys">This System</button>
        </div>
        <input class="gm-search" id="gm-search" type="search" placeholder="World, sector or grid (e.g. K18)" autocomplete="off">
        <div class="gm-card">
          <small id="gm-reg">Select a destination</small>
          <h3 id="gm-name">—</h3>
          <div class="gm-meta" id="gm-sub">Real Float64 km scale · d = v × t</div>
          <div class="gm-btns">
            <button class="primary" id="gm-course" disabled>Set Course</button>
            <button id="gm-warp" disabled>Jump</button>
            <button id="gm-clear" style="display:none;">Clear</button>
          </div>
        </div>
        <div class="gm-list" id="gm-list"></div>
      </aside>
      <div class="gm-plot">
        <canvas id="gm-cv"></canvas>
        <div class="gm-tools">
          <button class="gm-tool" id="gm-zi" title="Zoom in">+</button>
          <button class="gm-tool" id="gm-zo" title="Zoom out">−</button>
          <button class="gm-tool" id="gm-fit" title="Fit galaxy">⌖</button>
          <button class="gm-tool" id="gm-you" title="Find ship">◎</button>
        </div>
        <div class="gm-hint">Float64 km scale · 1 grid = 5,000 ly · Drag to pan · Scroll to zoom</div>
        <button class="gm-close" id="gm-close">Close (N)</button>
      </div>
    `;
    document.body.appendChild(root);

    const bcn = (this.beacon = document.createElement('div'));
    bcn.id = 'nav-beacon';
    bcn.innerHTML = `<div class="nb-star"><div class="nb-ring"></div></div><div class="nb-label" id="nb-lbl"></div>`;
    document.body.appendChild(bcn);
    this.nbLbl = bcn.querySelector('#nb-lbl');

    this.cv = root.querySelector('#gm-cv');
    this.g = this.cv.getContext('2d');
    this.search = root.querySelector('#gm-search');
    this.list = root.querySelector('#gm-list');
    this.countEl = root.querySelector('#gm-count');
    this.btnCourse = root.querySelector('#gm-course');
    this.btnWarp = root.querySelector('#gm-warp');
    this.btnClear = root.querySelector('#gm-clear');
    this.tabGal = root.querySelector('#gm-tab-gal');
    this.tabSys = root.querySelector('#gm-tab-sys');

    this.tabGal.onclick = () => this._setTab('galaxy');
    this.tabSys.onclick = () => this._setTab('system');
    root.querySelector('#gm-close').onclick = () => this.hide();
    root.querySelector('#gm-zi').onclick = () => this._zoomBy(1.6);
    root.querySelector('#gm-zo').onclick = () => this._zoomBy(0.625);
    root.querySelector('#gm-fit').onclick = () => { this.view = { ...DEFAULT_VIEW }; this._draw(); };
    root.querySelector('#gm-you').onclick = () => {
      const gp = this.ctx.galaxy3d?.currentGridPos() || this.current;
      if (gp) { this.view = { x: gp.x, y: gp.y, zoom: 4 }; this._draw(); }
    };
    this.search.oninput = () => { this._renderList(); this._draw(); };
    this.btnCourse.onclick = () => { if (this.selected) this.setCourse(this.selected); };
    this.btnWarp.onclick = () => { if (this.selected) this.warpTo(this.selected); };
    this.btnClear.onclick = () => {
      this.course = null;
      this.ctx.galaxy3d?.setTarget(null);
      this.beacon.classList.remove('on');
      this.btnClear.style.display = 'none';
      this.ctx.ui.toast('Course cleared');
      this._draw();
    };

    this.cv.addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();
      const rect = this.cv.getBoundingClientRect();
      this._zoomBy(Math.exp(clamp(-0.0025 * e.deltaY, -0.5, 0.5)), e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
    this.cv.addEventListener('pointerdown', e => {
      this.cv.setPointerCapture(e.pointerId);
      this._drag = { x: e.clientX, y: e.clientY };
      this._dragged = false;
      this.cv.style.cursor = 'grabbing';
    });
    this.cv.addEventListener('pointermove', e => {
      const rect = this.cv.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      if (this._drag) {
        const dx = e.clientX - this._drag.x, dy = e.clientY - this._drag.y;
        if (!this._dragged && Math.hypot(dx, dy) < 4) return;
        this._dragged = true;
        this._drag = { x: e.clientX, y: e.clientY };
        const { scale } = this._proj(rect.width, rect.height);
        this.view.x = clamp(this.view.x - dx / scale, -11, 11);
        this.view.y = clamp(this.view.y - dy / scale, -11, 11);
        this._draw();
        return;
      }
      if (this.tab === 'galaxy') {
        const hit = this._pickAt(mx, my, 10);
        if (hit !== this.hovered) {
          this.hovered = hit;
          this.cv.style.cursor = hit ? 'pointer' : 'grab';
          this._draw();
        }
      }
    });
    this.cv.addEventListener('pointerup', e => {
      if (this._drag && !this._dragged && this.tab === 'galaxy') {
        const rect = this.cv.getBoundingClientRect();
        const hit = this._pickAt(e.clientX - rect.left, e.clientY - rect.top, 18);
        if (hit) this.select(hit);
      }
      this._drag = null;
      this.cv.style.cursor = this.hovered ? 'pointer' : 'grab';
    });
    addEventListener('resize', () => { if (this.open) this._draw(); });
  }

  _setTab(t) {
    this.tab = t;
    this.tabGal.classList.toggle('on', t === 'galaxy');
    this.tabSys.classList.toggle('on', t === 'system');
    this.search.style.display = t === 'galaxy' ? '' : 'none';
    this._renderList();
  }

  async _loadWorlds() {
    try {
      const res = await fetch('assets/outer-rim/data/star-wars.json');
      if (res.ok) {
        const data = await res.json();
        const list = (data.worlds || []).map(row => placeWorld(row, WORLDS));
        const yavin = list.find(w => w.name === 'Yavin');
        if (yavin && !list.some(w => w.name === 'Death Star')) {
          const ds = placeWorld(['Death Star', yavin.grid, yavin.sector, yavin.region], WORLDS);
          ds.x = yavin.x + 0.14;
          ds.y = yavin.y - 0.16;
          ds.posKm = { x: yavin.posKm.x + 120_000, y: yavin.posKm.y, z: yavin.posKm.z - 80_000 };
          list.push(ds);
        }
        this.worlds = list;
      }
    } catch {}
    if (!this.worlds.length) {
      this.worlds = WORLDS.map((w, i) => placeWorld([w.name, '', w.sub, i < 5 ? 'Core' : 'Outer Rim'], WORLDS));
    }
    this.current = this.worlds.find(w => w.name === 'Coruscant') || this.worlds[0];
    this.selected = this.worlds.find(w => w.name === 'Tatooine') || this.worlds[1] || this.current;
    this.ctx.galaxy3d?.setWorlds(this.worlds, this.current);
    this.countEl.textContent = `Outer Rim · ${this.worlds.length.toLocaleString('en-US')} systems`;
    this._renderList();
    if (this.selected) this.select(this.selected);
    if (this.open) this._draw();
  }

  _proj(W, H) {
    const scale = (Math.min(W, H) / VIEW_SPAN) * this.view.zoom;
    const ox = W / 2 - this.view.x * scale;
    const oy = H / 2 - this.view.y * scale;
    return { W, H, ox, oy, scale, px: w => ox + w.x * scale, py: w => oy + w.y * scale };
  }

  _zoomBy(factor, mx, my) {
    const rect = this.cv.getBoundingClientRect();
    const next = clamp(this.view.zoom * factor, 0.85, 32);
    if (mx != null && my != null) {
      const { scale } = this._proj(rect.width, rect.height);
      const k = (1 - this.view.zoom / next) / scale;
      this.view.x = clamp(this.view.x + (mx - rect.width / 2) * k, -11, 11);
      this.view.y = clamp(this.view.y + (my - rect.height / 2) * k, -11, 11);
    }
    this.view.zoom = next;
    this._draw();
  }

  select(item) {
    this.selected = item;
    const isBody = !!item.role;
    const shipPos = this.ctx.galaxy3d?.shipPosKm;
    const dKm = shipPos && item.posKm ? distKm(shipPos, item.posKm) : 0;

    if (isBody) {
      this.root.querySelector('#gm-reg').textContent = `${item.role.toUpperCase()} · ${item.kind}`;
      this.root.querySelector('#gm-name').textContent = item.name;
      this.root.querySelector('#gm-sub').textContent = `Radius ${Math.round(item.radiusKm).toLocaleString('en-US')} km · ${formatDistKm(dKm)} away`;
      this.btnCourse.disabled = false;
      this.btnWarp.disabled = true;
    } else {
      const same = this.current && item.key === this.current.key;
      this.root.querySelector('#gm-reg').textContent = `${item.region}${item.grid ? ' · Grid ' + item.grid : ''}`;
      this.root.querySelector('#gm-name').textContent = item.name;
      const parts = [
        item.sector || 'Uncharted sector',
        `R = ${Math.round(item.radiusKm).toLocaleString('en-US')} km`,
        !same ? formatDistKm(dKm) + ' away' : 'Current system',
      ];
      this.root.querySelector('#gm-sub').textContent = parts.join(' · ');
      this.btnCourse.disabled = false;
      this.btnWarp.disabled = same;
    }
    this._renderList();
    this._draw();
  }

  setCourse(item) {
    const isBody = !!item.role;
    const target = {
      name: item.name,
      posKm: item.posKm,
      radiusKm: item.radiusKm || 5000,
      world: isBody ? null : item,
      body: isBody ? item : null,
      arrived: false,
    };
    this.course = target;
    this.ctx.galaxy3d?.setTarget(target);
    this.btnClear.style.display = '';
    this.hide();
    this.ctx.game.setAuto?.(false);
    const dKm = this.ctx.galaxy3d ? distKm(this.ctx.galaxy3d.shipPosKm, target.posKm) : 0;
    this.ctx.ui.toast(`Course set: ${target.name} (${formatDistKm(dKm)}) — point at the twinkling star`);
  }

  warpTo(w) {
    if (!w || w.role) return;
    this.current = w;
    this.ctx.galaxy3d?.enterSystem(w, true);
    this.course = null;
    this.ctx.galaxy3d?.setTarget(null);
    this.beacon.classList.remove('on');
    this.btnClear.style.display = 'none';
    this.hide();
    this.ctx.game.warpToWorld?.(w.worldIndex ?? 0, w.name);
  }

  show() {
    this.open = true;
    this.root.classList.add('on');
    this.ctx.ui.open = true;
    this.ctx.ui.release();
    if (!this.selected && this.worlds.length) this.select(this.worlds[0]);
    this._renderList();
    requestAnimationFrame(() => this._draw());
    if (this.tab === 'galaxy') setTimeout(() => this.search.focus(), 60);
  }

  hide() {
    this.open = false;
    this.root.classList.remove('on');
    this.ctx.ui.open = false;
  }

  toggle() {
    if (this.open) this.hide();
    else this.show();
  }

  _filtered() {
    const q = fold(this.search.value);
    if (!q) {
      const feat = FEATURED.map(n => this.worlds.find(w => w.name === n)).filter(Boolean);
      const seen = new Set(feat.map(w => w.key));
      return feat.concat(this.worlds.filter(w => !seen.has(w.key)));
    }
    return this.worlds
      .filter(w => w.search.includes(q))
      .sort((a, b) => {
        const rank = w => (w.folded === q ? 0 : w.folded.startsWith(q) ? 1 : w.folded.includes(q) ? 2 : 3);
        return rank(a) - rank(b) || a.name.localeCompare(b.name, 'en');
      });
  }

  _renderList() {
    this.list.innerHTML = '';
    if (this.tab === 'system') {
      const sys = this.ctx.galaxy3d?.currentSystem;
      if (!sys) return;
      const sp = this.ctx.galaxy3d.shipPosKm;
      for (const b of sys.bodies) {
        const dKm = Math.max(0, distKm(sp, b.posKm) - b.radiusKm);
        const btn = document.createElement('button');
        btn.className = 'gm-row' + (this.selected?.id === b.id ? ' on' : '');
        btn.innerHTML = `<span><b>${b.name}</b><em>${b.role} · R ${Math.round(b.radiusKm).toLocaleString('en-US')} km</em></span><code>${formatDistKm(dKm)}</code>`;
        btn.onclick = () => this.select(b);
        this.list.appendChild(btn);
      }
      return;
    }
    const shown = this._filtered().slice(0, 60);
    for (const w of shown) {
      const isCur = this.current?.key === w.key;
      const b = document.createElement('button');
      b.className = 'gm-row' + (this.selected?.key === w.key ? ' on' : '');
      b.innerHTML = `<span><b>${w.name}</b><em>${w.region}${w.sector ? ' · ' + w.sector : ''}</em></span><code>${isCur ? 'YOU' : w.grid}</code>`;
      b.onclick = () => {
        this.select(w);
        const rect = this.cv.getBoundingClientRect();
        const p = this._proj(rect.width, rect.height);
        const sx = p.px(w), sy = p.py(w);
        if (sx < 24 || sx > rect.width - 24 || sy < 24 || sy > rect.height - 24) {
          this.view.x = w.x;
          this.view.y = w.y;
          this._draw();
        }
      };
      this.list.appendChild(b);
    }
  }

  _draw() {
    const rect = this.cv.parentElement.getBoundingClientRect();
    const W = Math.max(100, rect.width), H = Math.max(100, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) {
      this.cv.width = Math.round(W * dpr);
      this.cv.height = Math.round(H * dpr);
    }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const p = this._proj(W, H);
    const { ox, oy, scale } = p;
    const radPx = MAP_RADIUS * scale;

    g.save();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = clamp(0.92 / Math.sqrt(this.view.zoom), 0.22, 0.92);
    g.drawImage(getBackdrop(), ox - radPx, oy - radPx, 2 * radPx, 2 * radPx);
    g.restore();

    g.lineWidth = 1;
    g.font = '10px monospace';
    g.fillStyle = '#819dbd';
    for (let i = 0; i <= 24; i++) {
      const gx = ox + (i - 12) * scale;
      const gy = oy + (i - 10) * scale;
      g.strokeStyle = 'rgba(142,188,252,0.08)';
      g.beginPath(); g.moveTo(gx, 0); g.lineTo(gx, H); g.moveTo(0, gy); g.lineTo(W, gy); g.stroke();
      if (scale > 40) {
        if (i < 24) g.fillText(String.fromCharCode(65 + i), gx + scale / 2 - 3, 16);
        if (gy + scale / 2 < H - 36) g.fillText(String(i + 1), 8, gy + scale / 2);
      }
    }

    g.strokeStyle = 'rgba(140,202,255,0.18)';
    for (const r of [2.4, 4.8, 7, 10.1]) {
      g.beginPath(); g.arc(ox, oy, scale * r, 0, TAU); g.stroke();
    }

    const q = this.tab === 'galaxy' ? fold(this.search.value) : '';
    const hits = q ? new Set(this._filtered().map(w => w.key)) : null;
    const visible = [];
    for (const w of this.worlds) {
      const sx = p.px(w), sy = p.py(w);
      if (sx < -4 || sy < -4 || sx > W + 4 || sy > H + 4) continue;
      visible.push(w);
      const isHit = hits?.has(w.key);
      const sz = isHit ? 2.8 : 0.65 + Math.pow(w.seed, 4) * 0.9 + 0.16 * Math.min(this.view.zoom - 1, 4);
      g.fillStyle = isHit ? '#ffd495' : hits ? 'rgba(147,195,246,0.45)' : w.seed > 0.8 ? '#f5fbff' : 'rgba(148,204,248,0.75)';
      g.beginPath(); g.arc(sx, sy, sz, 0, TAU); g.fill();
    }

    const gp = this.ctx.galaxy3d?.currentGridPos();
    const liveCur = gp ? { x: gp.x, y: gp.y, name: this.current?.name || 'Ship', key: this.current?.key } : this.current;
    const selWorld = this.selected && !this.selected.role ? this.selected : null;
    if (liveCur && selWorld && liveCur.key !== selWorld.key) {
      const x1 = p.px(liveCur), y1 = p.py(liveCur), x2 = p.px(selWorld), y2 = p.py(selWorld);
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2);
      g.lineWidth = 4; g.strokeStyle = 'rgba(5,16,29,0.7)'; g.stroke();
      g.lineWidth = 1.8; g.setLineDash([7, 4]); g.strokeStyle = '#ffcf89'; g.stroke(); g.setLineDash([]);
    }

    const placed = [];
    const drawLabel = (w, text, color, major) => {
      const sx = p.px(w), sy = p.py(w);
      if (sx < 0 || sy < 0 || sx > W || sy > H) return;
      g.font = major ? '600 13px system-ui, sans-serif' : '500 11px system-ui, sans-serif';
      const tw = g.measureText(text).width + 14;
      const th = major ? 26 : 20;
      const lx = sx + tw + 16 > W ? sx - tw - 12 : sx + 12;
      const ly = clamp(sy - th / 2, 4, H - th - 4);
      const pad = major ? 4 : 6;
      if (placed.some(b => b.x < lx + tw + pad && b.x + b.w + pad > lx && b.y < ly + th + pad && b.y + b.h + pad > ly)) return;
      placed.push({ x: lx, y: ly, w: tw, h: th, world: w });

      g.beginPath(); g.arc(sx, sy, major ? 6 : 3.5, 0, TAU); g.fillStyle = '#071224'; g.fill();
      g.beginPath(); g.arc(sx, sy, major ? 3.8 : 2.2, 0, TAU); g.fillStyle = color; g.fill();
      if (major) {
        g.strokeStyle = color; g.lineWidth = 1.2;
        g.beginPath(); g.arc(sx, sy, 9, 0, TAU); g.stroke();
        g.fillStyle = 'rgba(4,17,28,0.92)';
        g.beginPath(); g.roundRect(lx, ly, tw, th, 5); g.fill();
        g.strokeStyle = color; g.lineWidth = 1; g.stroke();
      } else {
        g.shadowColor = '#000814'; g.shadowBlur = 5;
      }
      g.fillStyle = color;
      g.textBaseline = 'middle';
      g.fillText(text, lx + 7, ly + th / 2);
      g.shadowBlur = 0;
      g.textBaseline = 'alphabetic';
    };

    if (liveCur) drawLabel(liveCur, `${liveCur.name} · YOU`, '#72f1ff', true);
    if (selWorld && selWorld.key !== liveCur?.key) drawLabel(selWorld, selWorld.name, '#ffcf89', true);
    if (this.hovered && this.hovered.key !== liveCur?.key && this.hovered.key !== selWorld?.key) {
      drawLabel(this.hovered, this.hovered.name, '#ffffff', true);
    }

    if (this.view.zoom < 2.4) {
      g.font = '500 10px monospace';
      g.fillStyle = 'rgba(201,230,255,0.62)';
      g.textAlign = 'center';
      for (const [label, x, y] of REGION_LABELS) {
        g.fillText(label.split('').join(' '), ox + x * scale, oy + y * scale);
      }
      g.textAlign = 'left';
    }

    const feat = visible
      .filter(w => FEATURED.includes(w.name) || hits?.has(w.key))
      .sort((a, b) => Number(FEATURED.includes(b.name)) - Number(FEATURED.includes(a.name)) || b.seed - a.seed);
    for (const w of this.view.zoom > 2.2 ? feat.concat(visible) : feat) {
      if (placed.some(b => b.world === w)) continue;
      drawLabel(w, w.name, hits?.has(w.key) ? '#ffcf89' : '#d8ecff', false);
    }
    this._hitLabels = placed;
  }

  _pickAt(mx, my, maxD) {
    const lbl = this._hitLabels.find(b => b.world && mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);
    if (lbl?.world) return lbl.world;
    const rect = this.cv.getBoundingClientRect();
    const p = this._proj(rect.width, rect.height);
    let best = null, bd = maxD;
    for (const w of this.worlds) {
      const d = Math.hypot(mx - p.px(w), my - p.py(w));
      if (d < bd) { bd = d; best = w; }
    }
    return best;
  }

  update(sim, camera, inside) {
    const g3d = this.ctx.galaxy3d;
    if (!this.course || inside || !g3d) {
      this.beacon.classList.remove('on');
      return;
    }
    const { name, posKm, radiusKm, world } = this.course;
    const dx = posKm.x - g3d.shipPosKm.x;
    const dy = posKm.y - g3d.shipPosKm.y;
    const dz = posKm.z - g3d.shipPosKm.z;
    const dKm = Math.hypot(dx, dy, dz);
    const orbitR = (radiusKm || 5000) * 2.8;

    if (dKm < orbitR && !this.course.arrived) {
      this.course.arrived = true;
      if (world) {
        this.current = world;
        g3d.enterSystem(world, false);
        this.ctx.space?.set(world.worldIndex ?? 0);
      }
      this.ctx.ui.arrive(name, world ? (world.sector || world.region) : 'Orbit reached');
      this.ctx.audio?.sfx?.('chime');
      this.course = null;
      g3d.setTarget(null);
      this.beacon.classList.remove('on');
      this.btnClear.style.display = 'none';
      return;
    }

    // Project real Float64 direction into camera screen space
    const inv = 1 / Math.max(1e-6, dKm);
    this._v.set(dx * inv * 1000, dy * inv * 1000, dz * inv * 1000).project(camera);
    let sx = (this._v.x * 0.5 + 0.5) * innerWidth;
    let sy = (-this._v.y * 0.5 + 0.5) * innerHeight;
    let off = false;
    if (this._v.z > 1) {
      sx = innerWidth - sx;
      sy = innerHeight - sy;
      off = true;
    }
    const pad = 56;
    if (sx < pad || sx > innerWidth - pad || sy < pad || sy > innerHeight - pad) {
      const lx = sx - innerWidth / 2, ly = sy - innerHeight / 2;
      const sc = Math.min((innerWidth / 2 - pad) / Math.max(1, Math.abs(lx)), (innerHeight / 2 - pad) / Math.max(1, Math.abs(ly)));
      sx = innerWidth / 2 + lx * sc;
      sy = innerHeight / 2 + ly * sc;
      off = true;
    }
    const remKm = Math.max(0, dKm - orbitR);
    const eta = g3d.speedKms > 0.001 ? formatEta(remKm / g3d.speedKms) : '—';
    this.beacon.classList.add('on');
    this.beacon.style.left = `${sx}px`;
    this.beacon.style.top = `${sy}px`;
    this.nbLbl.textContent = `${off ? '▸ ' : ''}${name} · ${formatDistKm(remKm)} · ETA ${eta}`;
  }
}
