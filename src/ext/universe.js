/**
 * Real-scale Universe Math & Multi-Body System Generator (Float64 kilometers).
 *
 * One single unit system across the entire engine:
 *   - Distances & positions: double-precision kilometers (km)
 *   - Speeds: km/s (sublight m/s = km/s * 1000, supercruise = multiples of c / ly/s)
 *   - Travel strictly obeys: d = v * t   and   ETA = remaining_km / speed_kms
 */

export const AU_KM = 149_597_870.7;
export const LY_KM = 9_460_730_472_580.8;
export const C_KMS = 299_792.458; // speed of light in km/s
export const GRID_TO_LY = 5_000; // 24 grid squares ≈ 120,000 ly Star Wars galaxy
export const GRID_TO_KM = GRID_TO_LY * LY_KM;
export const MAP_RADIUS = 12;

export const REGION_RINGS = {
  'Deep Core': [0.2, 1.1],
  Core: [0.8, 2.8],
  'Core Worlds': [0.8, 2.8],
  Colonies: [2.4, 3.8],
  'Inner Rim': [3.1, 4.7],
  'Expansion Region': [3.5, 5.2],
  'Mid Rim': [5.1, 6.7],
  'Outer Rim': [6.8, 9.5],
  'Unknown Regions': [7.6, 9.9],
  'Beyond the galaxy': [12, 12.4],
};

// Exact Outer Rim avalanche FNV-1a hash (deterministic, zero diagonal striping)
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x1000193);
  }
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

export function fold(s) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

// Known physical radii in km for iconic Star Wars worlds
const KNOWN_RADIUS_KM = {
  coruscant: 6120,
  tatooine: 5232,
  hoth: 3600,
  mustafar: 2100,
  naboo: 6060,
  kamino: 7050,
  dagobah: 4450,
  alderaan: 6250,
  corellia: 5500,
  geonosis: 5685,
  kashyyyk: 6380,
  mandalore: 4600,
  scarif: 4900,
  bespin: 59000,
  yavin: 52000,
  'yavin 4': 5100,
  endor: 49000,
  jakku: 5300,
  dantooine: 5800,
  exegol: 6020,
  'death star': 80,
};

const KNOWN_KIND = {
  coruscant: 'city',
  corellia: 'city',
  tatooine: 'desert',
  geonosis: 'desert',
  jakku: 'desert',
  dantooine: 'garden',
  hoth: 'ice',
  mustafar: 'lava',
  naboo: 'garden',
  alderaan: 'garden',
  scarif: 'garden',
  kamino: 'ocean',
  dagobah: 'forest',
  kashyyyk: 'forest',
  'yavin 4': 'forest',
  bespin: 'gas',
  yavin: 'gas',
  endor: 'gas',
  exegol: 'storm',
  mandalore: 'rock',
  'death star': 'station',
};

const KIND_LIST = ['rock', 'desert', 'ice', 'lava', 'forest', 'garden', 'ocean', 'gas', 'city', 'storm'];

export const KIND_TEX = {
  city: 'assets/outer-rim/textures/exo/sd/bare-03.jpg',
  desert: 'assets/outer-rim/textures/exo/sd/desert-04.jpg',
  ice: 'assets/outer-rim/textures/exo/sd/ice-03.jpg',
  lava: 'assets/outer-rim/textures/exo/sd/lava-01.jpg',
  forest: 'assets/outer-rim/textures/exo/sd/temperate-03.jpg',
  garden: 'assets/outer-rim/textures/exo/sd/temperate-07.jpg',
  ocean: 'assets/outer-rim/textures/exo/sd/temperate-02.jpg',
  gas: 'assets/outer-rim/textures/jupiter.jpg',
  rock: 'assets/outer-rim/textures/exo/sd/bare-02.jpg',
  storm: 'assets/outer-rim/textures/neptune.jpg',
  station: 'assets/outer-rim/textures/moon.jpg',
};

export const KIND_ATM = {
  city: 0x6ea8ff,
  desert: 0xffb973,
  ice: 0x9ed8ff,
  lava: 0xff6230,
  forest: 0x76e0a8,
  garden: 0x6ec4ff,
  ocean: 0x5ab8ff,
  gas: 0xffc886,
  rock: 0xd8bda6,
  storm: 0x8ea0ff,
  station: 0x99aabb,
};

/** Place a single Star Wars world record [name, grid, sector, region] into Float64 km space. */
export function placeWorld([name, grid, sector, region], builtInWorlds = []) {
  const m = hash(name);
  const n = hash(name + ' v');
  const o = hash(name + ' w');
  const zHash = hash(name + ' z');
  let gx, gy;
  if (grid && /^[A-Z]\d+/i.test(grid)) {
    gx = grid.toUpperCase().charCodeAt(0) - 65 - 11.5 + (n - 0.5) * 0.86;
    gy = Number(grid.slice(1)) - 10.5 + (o - 0.5) * 0.86;
  } else if (name === 'Coruscant') {
    gx = -0.5;
    gy = -0.6;
  } else {
    const [rMin, rMax] = REGION_RINGS[region] ?? [3, 9];
    const r = rMin + (rMax - rMin) * o;
    gx = Math.cos(n * Math.PI * 2) * r;
    gy = Math.sin(n * Math.PI * 2) * r;
  }
  const gz = (zHash - 0.5) * 0.65; // thin galactic disk thickness (~3,250 ly)

  const key = name.toLowerCase();
  const kind = KNOWN_KIND[key] || KIND_LIST[Math.floor(m * KIND_LIST.length)];
  const defaultRadius =
    kind === 'gas' ? 28000 + m * 42000 :
    kind === 'rock' || kind === 'lava' ? 2200 + m * 2400 :
    3800 + m * 3600;
  const radiusKm = KNOWN_RADIUS_KM[key] || Math.round(defaultRadius);
  const matchIdx = builtInWorlds.findIndex(w => w.name.toLowerCase() === key);

  return {
    key,
    name,
    grid: grid || '',
    sector: sector || '',
    region: region || 'Outer Rim',
    x: gx, // map grid X (-12..12)
    y: gy, // map grid Y (-12..12)
    z: gz, // galactic plane offset
    // Exact permanent Float64 universe coordinates in kilometers!
    posKm: {
      x: gx * GRID_TO_KM,
      y: gz * GRID_TO_KM,
      z: -gy * GRID_TO_KM,
    },
    kind,
    radiusKm,
    seed: m,
    folded: fold(name),
    search: [fold(name), fold(sector), fold(region), (grid || '').toLowerCase(), kind].filter(Boolean).join(' '),
    worldIndex: matchIdx >= 0 ? matchIdx : Math.floor(m * Math.max(1, builtInWorlds.length)),
  };
}

/** Deterministic multi-body star system around a world (star(s) + 3–6 planets + moons in real km). */
export function generateSystem(world) {
  const s = world.seed;
  const ox = world.posKm.x, oy = world.posKm.y, oz = world.posKm.z;
  const bodies = [];

  // Central star (twin suns for Tatooine!)
  const isTwin = world.key === 'tatooine';
  const starR = Math.round(520_000 + hash(world.name + ' sr') * 480_000);
  const starColors = [0xfff0d2, 0xffdfb0, 0xdcecff, 0xffc696, 0xfff8ea];
  const starColor = starColors[Math.floor(hash(world.name + ' sc') * starColors.length)];
  bodies.push({
    id: `${world.key}-star-a`,
    name: isTwin ? `${world.name} I` : `${world.name} Star`,
    role: 'star',
    kind: 'star',
    color: isTwin ? 0xffe4aa : starColor,
    radiusKm: starR,
    orbitKm: 0,
    orbitPhase: 0,
    orbitSpeed: 0,
    posKm: { x: ox - (isTwin ? starR * 2.4 : 0), y: oy, z: oz },
  });
  if (isTwin) {
    bodies.push({
      id: `${world.key}-star-b`,
      name: `${world.name} II`,
      role: 'star',
      kind: 'star',
      color: 0xffaa66,
      radiusKm: Math.round(starR * 0.78),
      orbitKm: 0,
      orbitPhase: Math.PI,
      orbitSpeed: 0,
      posKm: { x: ox + starR * 2.4, y: oy + starR * 0.3, z: oz },
    });
  }

  // Planets orbiting the star in real AU
  const count = 4 + Math.floor(hash(world.name + ' pc') * 3); // 4..6 planets
  const primaryIdx = Math.min(count - 1, Math.max(1, Math.floor(hash(world.name + ' pi') * (count - 1))));
  const auBase = [0.42, 0.78, 1.15, 1.85, 3.1, 5.2];
  let primaryBody = null;

  for (let i = 0; i < count; i++) {
    const isPrimary = i === primaryIdx;
    const au = auBase[i] + (hash(world.name + ' au' + i) - 0.5) * 0.22;
    const orbitKm = au * AU_KM;
    const phase = hash(world.name + ' ph' + i) * Math.PI * 2;
    const kind = isPrimary ? world.kind : KIND_LIST[Math.floor(hash(world.name + ' k' + i) * KIND_LIST.length)];
    const rKm = isPrimary
      ? world.radiusKm
      : Math.round(kind === 'gas' ? 24000 + hash(world.name + ' r' + i) * 38000 : 2100 + hash(world.name + ' r' + i) * 4900);
    const orbitPeriodSec = Math.sqrt(Math.pow(au, 3)) * 31_557_600; // Kepler's 3rd law!
    const bx = ox + Math.cos(phase) * orbitKm;
    const bz = oz + Math.sin(phase) * orbitKm;
    const body = {
      id: isPrimary ? world.key : `${world.key}-p${i + 1}`,
      name: isPrimary ? world.name : `${world.name} ${['b', 'c', 'd', 'e', 'f', 'g'][i]}`,
      role: isPrimary ? 'primary' : 'planet',
      kind,
      radiusKm: rKm,
      orbitKm,
      orbitAu: au,
      orbitPhase: phase,
      orbitSpeed: (Math.PI * 2) / orbitPeriodSec,
      hasRings: kind === 'gas' || hash(world.name + ' rg' + i) > 0.78,
      parentId: `${world.key}-star-a`,
      posKm: { x: bx, y: oy, z: bz },
    };
    bodies.push(body);
    if (isPrimary) primaryBody = body;

    // Add 1–2 moons around primary & gas giants at real lunar distances
    if (isPrimary || kind === 'gas') {
      const mCount = isPrimary ? 1 + (hash(world.name + ' mc') > 0.5 ? 1 : 0) : 1;
      for (let m = 0; m < mCount; m++) {
        const mR = Math.round(620 + hash(world.name + ` mr${i}_${m}`) * 1850);
        const mOrbitKm = rKm * (4.5 + m * 3.8 + hash(world.name + ` mo${i}_${m}`) * 2.5) + (kind === 'gas' ? 220_000 : 80_000);
        const mPh = hash(world.name + ` mp${i}_${m}`) * Math.PI * 2;
        bodies.push({
          id: `${body.id}-m${m + 1}`,
          name: `${body.name} Moon ${m === 0 ? 'I' : 'II'}`,
          role: 'moon',
          kind: m === 0 && world.key === 'endor' ? 'forest' : 'rock',
          radiusKm: mR,
          orbitKm: mOrbitKm,
          orbitPhase: mPh,
          orbitSpeed: 0.0000026,
          parentId: body.id,
          posKm: { x: bx + Math.cos(mPh) * mOrbitKm, y: oy + (m - 0.5) * rKm * 0.6, z: bz + Math.sin(mPh) * mOrbitKm },
        });
      }
    }
  }

  return {
    key: world.key,
    name: world.name,
    world,
    centerKm: { x: ox, y: oy, z: oz },
    primary: primaryBody || bodies[1] || bodies[0],
    bodies,
  };
}

export function distKm(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

export function formatDistKm(km) {
  const a = Math.abs(km);
  if (a < 1) return `${Math.round(a * 1000)} m`;
  if (a < 10_000) return `${a.toFixed(1)} km`;
  if (a < 1_000_000) return `${Math.round(a).toLocaleString('en-US')} km`;
  if (a < 0.08 * AU_KM) return `${(a / 1e6).toFixed(2)} M km`;
  if (a < 0.02 * LY_KM) return `${(a / AU_KM).toFixed(2)} AU`;
  const ly = a / LY_KM;
  return ly >= 100 ? `${Math.round(ly).toLocaleString('en-US')} ly` : `${ly.toFixed(2)} ly`;
}

export function formatSpeedKms(kms) {
  const a = Math.abs(kms);
  if (a < 1) return `${(a * 1000).toFixed(0)} m/s`;
  if (a < 30_000) return `${a.toFixed(a < 100 ? 1 : 0)} km/s`;
  const c = a / C_KMS;
  if (c < 10_000) return `${c.toFixed(c < 10 ? 2 : 0)} c`;
  return `${(a / LY_KM).toFixed(1)} ly/s`;
}

export function formatEta(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  if (sec > 365 * 86400) return `${(sec / (365 * 86400)).toFixed(1)} yr`;
  if (sec > 86400) return `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h`;
  if (sec > 3600) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
  if (sec >= 60) return `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;
  return `${Math.max(1, Math.ceil(sec))} s`;
}
