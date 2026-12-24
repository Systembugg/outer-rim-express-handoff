const MAP = [['front', 'loco'], ['front', 'parlor'], ['front', 'dining'], ['cabins', 'cabins'], ['mid', 'suite'], ['mid', 'observatory'], ['mid', 'cinema'], ['onsen', 'onsen'], ['library', 'library'], ['club', 'club'], ['aquarium', 'aquarium'], ['market', 'market'], ['aurora', 'aurora'], ['garage', 'garage']];
export const roomDef = async i => (await import(`./${MAP[i][0]}.js`))[MAP[i][1]];
