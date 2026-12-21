// Normalización de estados de bloque LEGACY (Minecraft 1.12 y anteriores,
// pre-Flattening 1.13) → equivalente moderno (nombre + propiedades). Muchos
// bloques 1.12 guardaban el subtipo en una propiedad `variant`/`color`/`type`
// que en 1.13 pasó a ser un bloque distinto; sin convertirlo, el visor no
// encuentra el modelo y sale un cubo de color plano.

import { BlockState } from './types'

const MC = 'minecraft:'
const bs = (name: string, properties?: Record<string, string>): BlockState =>
  properties && Object.keys(properties).length ? { name: MC + name, properties } : { name: MC + name }

// ── Mapas de variante → bloque moderno ────────────────────────────────────────
const STONE: Record<string, string> = {
  stone: 'stone', granite: 'granite', smooth_granite: 'polished_granite',
  diorite: 'diorite', smooth_diorite: 'polished_diorite',
  andesite: 'andesite', smooth_andesite: 'polished_andesite',
}
const DIRT: Record<string, string> = { dirt: 'dirt', coarse_dirt: 'coarse_dirt', podzol: 'podzol' }
const SANDSTONE: Record<string, string> = { default: 'sandstone', chiseled_sandstone: 'chiseled_sandstone', smooth_sandstone: 'cut_sandstone' }
const RED_SANDSTONE: Record<string, string> = { default: 'red_sandstone', chiseled_red_sandstone: 'chiseled_red_sandstone', smooth_red_sandstone: 'cut_red_sandstone' }
const STONEBRICK: Record<string, string> = { stonebrick: 'stone_bricks', mossy_stonebrick: 'mossy_stone_bricks', cracked_stonebrick: 'cracked_stone_bricks', chiseled_stonebrick: 'chiseled_stone_bricks' }
const PRISMARINE: Record<string, string> = { prismarine: 'prismarine', prismarine_bricks: 'prismarine_bricks', dark_prismarine: 'dark_prismarine' }
const RED_FLOWER: Record<string, string> = {
  poppy: 'poppy', blue_orchid: 'blue_orchid', allium: 'allium', houstonia: 'azure_bluet',
  red_tulip: 'red_tulip', orange_tulip: 'orange_tulip', white_tulip: 'white_tulip',
  pink_tulip: 'pink_tulip', oxeye_daisy: 'oxeye_daisy',
}
const DOUBLE_PLANT: Record<string, string> = {
  sunflower: 'sunflower', syringa: 'lilac', double_grass: 'tall_grass',
  double_fern: 'large_fern', double_rose: 'rose_bush', paeonia: 'peony',
}
const TALLGRASS: Record<string, string> = { grass: 'short_grass', fern: 'fern', dead_bush: 'dead_bush' }
const SLAB_VARIANT: Record<string, string> = {
  stone: 'smooth_stone', sandstone: 'sandstone', wood_old: 'petrified_oak',
  cobblestone: 'cobblestone', brick: 'brick', smooth_brick: 'stone_brick',
  nether_brick: 'nether_brick', quartz: 'quartz',
}

const WOODS = new Set(['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'])
const slabType = (props: Record<string, string>, dbl: boolean) =>
  dbl ? 'double' : (props.half === 'top' ? 'top' : 'bottom')

// Mods que envuelven un bloque vanilla y lo guardan como "mod:minecraft/bloque"
// (Diagonal Fences, Diagonal Walls, Easy Magic, Easy Anvils...). Se dibujan como el
// bloque vanilla; las propiedades de más (north_east...) no casan con nada y no estorban.
const ENVUELTO_VANILLA = /^[a-z0-9_.-]+:minecraft\/([a-z0-9_]+)$/

// En 1.12 el gris claro se llamaba "silver".
const color = (c: string | undefined) => (!c ? 'white' : c === 'silver' ? 'light_gray' : c)

const SETAS_GIGANTES = new Set(['red_mushroom_block', 'brown_mushroom_block', 'mushroom_stem'])

// Palanca 1.12: facing = up_x/up_z (en el suelo), down_x/down_z (en el techo) o la pared.
function palanca(p: Record<string, string>): BlockState {
  const f = p.facing ?? 'up_z'
  const powered = p.powered ?? 'false'
  if (f.startsWith('up_'))   return bs('lever', { face: 'floor',   facing: f === 'up_x' ? 'east' : 'north', powered })
  if (f.startsWith('down_')) return bs('lever', { face: 'ceiling', facing: f === 'down_x' ? 'east' : 'north', powered })
  return bs('lever', { face: 'wall', facing: f, powered })
}

export function normalizeLegacyBlockState(b: BlockState): BlockState {
  const envuelto = ENVUELTO_VANILLA.exec(b.name)
  if (envuelto) b = { ...b, name: MC + envuelto[1] }
  const short = b.name.replace(/^minecraft:/, '')
  const p = b.properties ?? {}

  // Sin propiedades, las setas gigantes no casan con ninguna cara del multipart y
  // no se veían. En vanilla, por defecto, todas sus caras van por fuera (true).
  if (SETAS_GIGANTES.has(short) && !Object.keys(p).length) {
    return bs(short, { north: 'true', east: 'true', south: 'true', west: 'true', up: 'true', down: 'true' })
  }
  // El bambú sin propiedades tampoco casaba: el tallo va con age=0, sin hojas.
  if (short === 'bamboo' && !Object.keys(p).length) return bs('bamboo', { age: '0', leaves: 'none', stage: '0' })
  if (short.startsWith('silver_')) return normalizeLegacyBlockState({ ...b, name: MC + 'light_gray_' + short.slice(7) })
  const facing = p.facing
  const deLado = !!facing && facing !== 'up'
  const v = p.variant

  switch (short) {
    // ── Dependientes de propiedad (on/off, pared) ──────────────────────────────
    case 'unpowered_repeater':   return bs('repeater',   { ...p, powered: 'false' })
    case 'powered_repeater':     return bs('repeater',   { ...p, powered: 'true' })
    case 'unpowered_comparator': return bs('comparator', { ...p, powered: 'false' })
    case 'powered_comparator':   return bs('comparator', { ...p, powered: 'true' })
    case 'torch':                return deLado ? bs('wall_torch', { facing: facing! }) : b
    case 'redstone_torch':       return deLado ? bs('redstone_wall_torch', { facing: facing!, lit: 'true' })  : bs('redstone_torch', { lit: 'true' })
    case 'unlit_redstone_torch': return deLado ? bs('redstone_wall_torch', { facing: facing!, lit: 'false' }) : bs('redstone_torch', { lit: 'false' })

    // ── Variantes → bloque propio ──────────────────────────────────────────────
    case 'stone':      return bs(STONE[v] ?? 'stone')
    case 'dirt':       return bs(DIRT[v] ?? 'dirt', v === 'podzol' ? { snowy: p.snowy ?? 'false' } : undefined)
    case 'sand':       return bs(v === 'red_sand' ? 'red_sand' : 'sand')
    case 'planks':     return bs(WOODS.has(v) ? `${v}_planks` : 'oak_planks')
    case 'sapling':    return bs(WOODS.has(v) ? `${v}_sapling` : 'oak_sapling', p.stage ? { stage: p.stage } : undefined)
    case 'sandstone':  return bs(SANDSTONE[v] ?? 'sandstone')
    case 'red_sandstone': return bs(RED_SANDSTONE[v] ?? 'red_sandstone')
    case 'stonebrick': return bs(STONEBRICK[v] ?? 'stone_bricks')
    case 'prismarine': return bs(PRISMARINE[v] ?? 'prismarine')
    case 'sponge':     return bs(p.wet === 'true' ? 'wet_sponge' : 'sponge')
    case 'quartz_block':
      if (v === 'chiseled') return bs('chiseled_quartz_block')
      if (v === 'lines')    return bs('quartz_pillar', { axis: p.axis ?? 'y' })
      return bs('quartz_block')

    // Troncos/hojas (variant + axis)
    case 'log':
    case 'log2': {
      const w = v || 'oak'
      if (p.axis === 'none') return bs(`${w}_wood`)
      return bs(`${w}_log`, { axis: p.axis ?? 'y' })
    }
    case 'leaves':
    case 'leaves2':
      return bs(`${v || 'oak'}_leaves`)

    // Coloreados (color en propiedad)
    case 'wool':                  return bs(`${color(p.color)}_wool`)
    case 'carpet':                return bs(`${color(p.color)}_carpet`)
    case 'stained_glass':         return bs(`${color(p.color)}_stained_glass`)
    case 'stained_hardened_clay': return bs(`${color(p.color)}_terracotta`)
    case 'concrete':              return bs(`${color(p.color)}_concrete`)
    case 'concrete_powder':       return bs(`${color(p.color)}_concrete_powder`)
    case 'stained_glass_pane': {
      const { color: c, ...rest } = p
      return bs(`${color(c)}_stained_glass_pane`, rest)
    }
    case 'lever': return p.face ? b : palanca(p)

    // Flores
    case 'red_flower':    return bs(RED_FLOWER[v] ?? 'poppy')
    case 'yellow_flower': return bs('dandelion')
    case 'tallgrass':     return bs(TALLGRASS[p.type ?? v] ?? 'short_grass')
    case 'double_plant': {
      const base = DOUBLE_PLANT[v] ?? 'sunflower'
      return bs(base, { half: p.half === 'upper' ? 'upper' : 'lower' })
    }

    // Losas. Ojo: `stone_slab` también existe en 1.13+ (bloque propio, sin
    // `variant`). Solo convertimos si trae `variant` → es legacy.
    case 'stone_slab':        return v ? bs(`${SLAB_VARIANT[v] ?? 'smooth_stone'}_slab`, { type: slabType(p, false) }) : b
    case 'double_stone_slab': return bs(`${SLAB_VARIANT[v] ?? 'smooth_stone'}_slab`, { type: 'double' })
    case 'stone_slab2':        return bs('red_sandstone_slab', { type: slabType(p, false) })
    case 'double_stone_slab2': return bs('red_sandstone_slab', { type: 'double' })
    case 'wooden_slab':        return bs(`${WOODS.has(v) ? v : 'oak'}_slab`, { type: slabType(p, false) })
    case 'double_wooden_slab': return bs(`${WOODS.has(v) ? v : 'oak'}_slab`, { type: 'double' })

    // Nota: `stone_stairs` NO se convierte: en 1.14+ es un bloque real (escaleras
    // de piedra) y en 1.12 son de cobblestone; sin propiedad que los distinga,
    // preferimos no romper los modernos (los 1.12 salen como escaleras de piedra).

    default: return b
  }
}
