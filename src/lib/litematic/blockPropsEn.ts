// Block properties in English for the block panel of the viewer: "facing
// north", "upper half", "lit"... Same idea as blockProps.ts (Spanish): what
// matters most when placing repeaters, observers or stairs is which way they
// face, and "facing: north" isn't readable for everyone. Unknown properties are
// shown as they come, with "yes" and "no".

type Traductor = (v: string, base: string) => string

const DIR: Record<string, string> = { north: 'north', south: 'south', east: 'east', west: 'west', up: 'up', down: 'down' }
// "Facing: north": the label already says it, the value goes bare.
const DIR_FACING = DIR
// Rotation of signs, banners and standing heads: 16 directions, 0 = facing south.
const RUMBOS = ['south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest',
  'north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast']

export const YES_NO = (v: string) => v === 'true' ? 'yes' : v === 'false' ? 'no' : v

const SHAPE: Record<string, string> = {
  straight: 'straight', inner_left: 'inner left corner', inner_right: 'inner right corner',
  outer_left: 'outer left corner', outer_right: 'outer right corner',
  north_south: 'north-south', east_west: 'east-west',
  ascending_north: 'ascending north', ascending_south: 'ascending south',
  ascending_east: 'ascending east', ascending_west: 'ascending west',
  north_east: 'north-east curve', north_west: 'north-west curve', south_east: 'south-east curve', south_west: 'south-west curve',
}

function side(v: string, base: string): string {
  if (base === 'redstone_wire') return v === 'side' ? 'connected' : v === 'up' ? 'connected, going up' : v === 'none' ? 'no' : v
  if (base.endsWith('_wall')) return v === 'low' ? 'low wall' : v === 'tall' ? 'tall wall' : v === 'none' ? 'no' : YES_NO(v)
  if (v === 'true') return 'connected'
  if (v === 'false') return 'no'
  return v
}

const tal = (v: string) => v

// Property → [name, value translation].
export const PROPS_EN: Record<string, [string, Traductor]> = {
  facing: ['Facing', (v) => DIR_FACING[v] ?? v],
  horizontal_facing: ['Facing', (v) => DIR_FACING[v] ?? v],
  rotation: ['Facing', (v) => { const r = RUMBOS[parseInt(v, 10) & 15]; return r ?? v }],
  axis: ['Axis', (v) => v === 'y' ? 'vertical' : v === 'x' ? 'east-west' : v === 'z' ? 'north-south' : v],
  half: ['Half', (v) => v === 'upper' || v === 'top' ? 'upper half' : v === 'lower' || v === 'bottom' ? 'lower half' : v],
  type: ['Type', (v, base) => {
    if (base.endsWith('_slab')) return v === 'top' ? 'top slab' : v === 'bottom' ? 'bottom slab' : v === 'double' ? 'double slab' : v
    if (base.endsWith('chest')) return v === 'single' ? 'single chest' : v === 'left' ? 'left half of a double chest' : v === 'right' ? 'right half of a double chest' : v
    if (base === 'piston_head' || base === 'moving_piston') return v === 'sticky' ? 'sticky' : v === 'normal' ? 'normal' : v
    return v
  }],
  lit: ['State', (v) => v === 'true' ? 'lit' : v === 'false' ? 'unlit' : v],
  powered: ['Power', (v) => v === 'true' ? 'powered' : v === 'false' ? 'unpowered' : v],
  power: ['Signal strength', tal],
  delay: ['Delay', (v) => `${v} redstone ${v === '1' ? 'tick' : 'ticks'}`],
  locked: ['Locked', YES_NO],
  mode: ['Mode', (v) => ({ compare: 'compare', subtract: 'subtract', save: 'save', load: 'load', corner: 'corner', data: 'data' } as Record<string, string>)[v] ?? v],
  waterlogged: ['Waterlogged', YES_NO],
  open: ['Open', YES_NO],
  hinge: ['Hinge', (v) => v === 'left' ? 'on the left' : v === 'right' ? 'on the right' : v],
  part: ['Part', (v) => v === 'head' ? 'head' : v === 'foot' ? 'foot' : v],
  occupied: ['Occupied', YES_NO],
  extended: ['Extended', YES_NO],
  short: ['Short', YES_NO],
  enabled: ['Enabled', YES_NO],
  triggered: ['Triggered', YES_NO],
  attached: ['Attached', YES_NO],
  disarmed: ['Disarmed', YES_NO],
  inverted: ['Inverted', YES_NO],
  conditional: ['Conditional', YES_NO],
  persistent: ['Persistent', YES_NO],
  distance: ['Distance to log', tal],
  snowy: ['Snowy', YES_NO],
  hanging: ['Hanging', YES_NO],
  signal_fire: ['Signal fire', YES_NO],
  has_book: ['Has book', YES_NO],
  has_record: ['Has disc', YES_NO],
  has_bottle_0: ['Bottle 1', YES_NO], has_bottle_1: ['Bottle 2', YES_NO], has_bottle_2: ['Bottle 3', YES_NO],
  bottom: ['Resting on the ground', YES_NO],
  age: ['Growth', tal],
  level: ['Level', tal],
  layers: ['Layers', tal],
  candles: ['Candles', tal],
  pickles: ['Pickles', tal],
  eggs: ['Eggs', tal],
  hatch: ['Hatching', tal],
  bites: ['Bites', tal],
  charges: ['Charges', tal],
  honey_level: ['Honey', tal],
  note: ['Note', tal],
  flower_amount: ['Flowers', tal],
  segment_amount: ['Leaves', tal],
  // With a head on top, the note block plays that head's sound.
  instrument: ['Instrument', (v) => ({ harp: 'harp', basedrum: 'bass drum', snare: 'snare drum', hat: 'hi-hat', bass: 'bass', flute: 'flute', bell: 'bell', guitar: 'guitar', chime: 'chime', xylophone: 'xylophone', iron_xylophone: 'iron xylophone', cow_bell: 'cow bell', didgeridoo: 'didgeridoo', bit: 'bit', banjo: 'banjo', pling: 'pling',
    zombie: 'zombie head', skeleton: 'skeleton skull', creeper: 'creeper head', dragon: 'dragon head',
    wither_skeleton: 'wither skeleton skull', piglin: 'piglin head', custom_head: 'player head' } as Record<string, string>)[v] ?? v],
  in_wall: ['Next to a wall', YES_NO],
  moisture: ['Moisture', (v) => `${v} of 7`],
  berries: ['Has berries', YES_NO],
  stage: ['Stage', tal],
  drag: ['Pulls down', YES_NO],
  tip: ['Tip', YES_NO],
  unstable: ['Unstable', YES_NO],
  crafting: ['Crafting', YES_NO],
  bloom: ['Blooming', YES_NO],
  hydration: ['Hydration', (v) => `${v} of 3`],
  dusted: ['Brushed', tal],
  active: ['Active', YES_NO],
  natural: ['Natural', YES_NO],
  cracked: ['Cracked', YES_NO],
  ominous: ['Ominous', YES_NO],
  // Shelves placed in a row.
  side_chain: ['In a row', (v) => ({ unconnected: 'on its own', left: 'on the left', center: 'in the middle', right: 'on the right' } as Record<string, string>)[v] ?? v],
  face: ['Placed', (v) => v === 'floor' ? 'on the floor' : v === 'wall' ? 'on a wall' : v === 'ceiling' ? 'on the ceiling' : v],
  attachment: ['Placed', (v) => ({ floor: 'on the floor', ceiling: 'on the ceiling', single_wall: 'on a wall', double_wall: 'between two walls' } as Record<string, string>)[v] ?? v],
  shape: ['Shape', (v) => SHAPE[v] ?? v],
  thickness: ['Thickness', (v) => ({ tip: 'tip', tip_merge: 'merged tip', frustum: 'frustum', middle: 'middle', base: 'base' } as Record<string, string>)[v] ?? v],
  vertical_direction: ['Direction', (v) => v === 'up' ? 'up' : v === 'down' ? 'down' : v],
  tilt: ['Tilt', (v) => ({ none: 'none', unstable: 'unstable', partial: 'partial', full: 'full' } as Record<string, string>)[v] ?? v],
  leaves: ['Leaves', (v) => ({ none: 'none', small: 'small', large: 'large' } as Record<string, string>)[v] ?? v],
  orientation: ['Facing', (v) => { const [a, b] = v.split('_'); return DIR[a] && DIR[b] ? `${DIR[a]}, top towards ${DIR[b]}` : v }],
  sculk_sensor_phase: ['Phase', (v) => ({ inactive: 'inactive', active: 'active', cooldown: 'cooling down' } as Record<string, string>)[v] ?? v],
  // Sides of fences, walls, panes and redstone dust.
  north: ['North', side], south: ['South', side],
  east: ['East', side], west: ['West', side],
  up: ['Up', side], down: ['Down', side],
}

/** Chiseled bookshelf slots: slot_0_occupied... (the first one is 1). */
export const huecoEn = (n: number, v: string) => ({ label: `Slot ${n}`, value: v === 'true' ? 'occupied' : v === 'false' ? 'empty' : v })
