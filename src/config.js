/** Rename the train here; nameplates, title and menus all follow. */
export const NAME = 'Outer Rim × Astral Express';
// The consist: locomotive + thirteen coaches. The garage always rides last.
export const CARS = [
  { id: 'loco', name: 'Bridge & Engine', sub: 'Helm and Star Engine', tint: 0xffc070 },
  { id: 'parlor', name: 'Parlor Car', sub: 'Lounge, bar, phonograph', tint: 0xffc27a },
  { id: 'dining', name: 'Grand Dining', sub: 'Restaurant and kitchen', tint: 0xffb866 },
  { id: 'cabins', name: 'Sleeper Cabins', sub: 'Six private compartments', tint: 0xffc890 },
  { id: 'suite', name: 'Royal Suite', sub: 'Bedroom, hearth, bath', tint: 0xffb27a },
  { id: 'observatory', name: 'Observatory', sub: 'Glass dome and telescope', tint: 0x9fc8ff },
  { id: 'cinema', name: 'Cinema', sub: 'Four films, drawn live', tint: 0xff9a70 },
  { id: 'onsen', name: 'Onsen Garden', sub: 'Hot spring conservatory', tint: 0x9affd8 },
  { id: 'library', name: 'Archive', sub: 'Library and star orrery', tint: 0xffc27a },
  { id: 'club', name: 'Nova Club', sub: 'Dance floor and arcade', tint: 0xc58bff },
  { id: 'aquarium', name: 'Abyssal Aquarium', sub: 'A glass tunnel under a living sea', tint: 0x6fd8ff },
  { id: 'market', name: 'Lantern Street', sub: 'Night market in the rain', tint: 0xff9a5c },
  { id: 'aurora', name: 'Aurora Forest', sub: 'Snowfall, firs and a frozen lake', tint: 0x9fe8d8 },
  { id: 'garage', name: 'Garage', sub: 'Vehicle deck', tint: 0xcfe4ff },
];
export const WORLDS = [
  { id: 'terra', name: 'Terra', sub: 'Blue ocean world', type: 0, neb: ['#071022', '#1a2c55', '#0b1530'], sun: '#fff1dc', atm: '#5aa8ff', moon: '#8d8a86', dist: '0 ly' },
  { id: 'veyra', name: 'Veyra IX', sub: 'Eternal winter', type: 2, neb: ['#061018', '#1f4a5e', '#10283c'], sun: '#dff0ff', atm: '#a9dcff', moon: '#7e95a6', dist: '412 ly' },
  { id: 'auren', name: 'Auren', sub: 'Golden cloud giant', type: 1, neb: ['#140b06', '#5a3416', '#231430'], sun: '#ffe2b0', atm: '#ffc886', moon: '#b59a77', dist: '1,280 ly' },
  { id: 'lumina', name: 'Lumina Reverie', sub: 'Planet of festivities', type: 3, neb: ['#0c0620', '#5b2a7e', '#1c2468'], sun: '#ffd9f2', atm: '#d08bff', moon: '#7c6cab', dist: '2,905 ly' },
  { id: 'tethys', name: 'Tethys Deep', sub: 'Teal storm giant', type: 4, neb: ['#03100f', '#0f4f52', '#1b2350'], sun: '#eafff6', atm: '#7fe6da', moon: '#93a6b8', dist: '733 ly' },
  // Outer Rim Star Wars destinations
  { id: 'coruscant', name: 'Coruscant', sub: 'Galactic city-planet · Core', type: 0, neb: ['#080a18', '#222b52', '#191430'], sun: '#fff3d6', atm: '#6ea8ff', moon: '#a49b90', dist: 'Core' },
  { id: 'tatooine', name: 'Tatooine', sub: 'Twin-sun desert world · Outer Rim', type: 1, neb: ['#170d05', '#6b3e18', '#2d1a0d'], sun: '#ffdfb0', atm: '#ffb973', moon: '#b89a78', dist: 'Outer Rim' },
  { id: 'hoth', name: 'Hoth', sub: 'Frozen ice world · Outer Rim', type: 2, neb: ['#050e1c', '#1c4466', '#0c2038'], sun: '#e6f4ff', atm: '#9ed8ff', moon: '#8da3b8', dist: 'Outer Rim' },
  { id: 'mustafar', name: 'Mustafar', sub: 'Volcanic lava world · Outer Rim', type: 1, neb: ['#180504', '#6e1b0f', '#280a14'], sun: '#ffc296', atm: '#ff7048', moon: '#7d5b54', dist: 'Outer Rim' },
  { id: 'endor', name: 'Endor', sub: 'Forest moon & gas giant · Outer Rim', type: 4, neb: ['#04120c', '#164d36', '#0e2420'], sun: '#fff0d4', atm: '#76e0a8', moon: '#9aa88c', dist: 'Outer Rim' },
  { id: 'naboo', name: 'Naboo', sub: 'Ocean & garden world · Mid Rim', type: 0, neb: ['#061220', '#1e4268', '#142a3a'], sun: '#fff4dc', atm: '#6ec4ff', moon: '#99b09a', dist: 'Mid Rim' },
  { id: 'dagobah', name: 'Dagobah', sub: 'Mist-wrapped swamp world · Outer Rim', type: 4, neb: ['#050f0a', '#1d402c', '#141e22'], sun: '#d9ecd2', atm: '#7ab896', moon: '#7c8a7a', dist: 'Outer Rim' },
  { id: 'kamino', name: 'Kamino', sub: 'Eternal storm ocean · Wild Space', type: 2, neb: ['#040b18', '#153a5e', '#101c3a'], sun: '#dcecff', atm: '#6cb8ff', moon: '#869bb0', dist: 'Wild Space' },
];
export const TRACKS = [
  { id: 'gymnopedie_no_1', name: 'Gymnopédie No. 1', by: 'Kevin MacLeod' },
  { id: 'backbay_lounge', name: 'Backbay Lounge', by: 'Kevin MacLeod' },
  { id: 'dreamy_flashback', name: 'Dreamy Flashback', by: 'Kevin MacLeod' },
  { id: 'bossa_antigua', name: 'Bossa Antigua', by: 'Kevin MacLeod' },
  { id: 'space_jazz', name: 'Space Jazz', by: 'Kevin MacLeod' },
  { id: 'floating_cities', name: 'Floating Cities', by: 'Kevin MacLeod' },
  { id: 'frozen_star', name: 'Frozen Star', by: 'Kevin MacLeod' },
  { id: 'voxel_revolution', name: 'Voxel Revolution', by: 'Kevin MacLeod' },
];
