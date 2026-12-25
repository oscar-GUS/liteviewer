// Mobs y demás entidades con cuerpo: del NBT a la clave de su aspecto. La malla la
// hace mobMesh.ts; aquí no entra Three.js porque esto corre también en el parser.
//
// Modelos, texturas y poses NO se escriben aquí: salen de los renderizadores del
// propio Minecraft (tools/build-mobs.mjs) y se leen de public/mobs.json. Cada
// combinación de mob + variante + cría tiene su clave (`cow|cold|baby`), y lo que
// hace este fichero es componerla con las mismas reglas que el juego.

import type { NbtCompound } from './nbt'
import type { Mob } from './types'

// ── Del NBT al aspecto ────────────────────────────────────────────────────────

const COLORES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
const CARAS = ['down', 'up', 'north', 'south', 'west', 'east']
const CABALLOS = ['white', 'creamy', 'chestnut', 'brown', 'black', 'gray', 'dark_brown']
const MARCAS = ['none', 'white', 'white_field', 'white_dots', 'black_dots']
const LLAMAS = ['creamy', 'white', 'brown', 'gray']
const CONEJOS = ['brown', 'white', 'black', 'white_splotched', 'gold', 'salt']
const LOROS = ['red_blue', 'blue', 'green', 'yellow_blue', 'gray']
const AJOLOTES = ['lucy', 'wild', 'gold', 'cyan', 'blue']
// [cuerpo pequeño, cuerpo grande]
const PECES = [
  ['kob', 'sunstreak', 'snooper', 'dasher', 'brinely', 'spotty'],
  ['flopper', 'stripey', 'glitter', 'blockfish', 'betty', 'clayfish'],
]

/** Nombres que tenían antes de la 1.13 y la 1.16. */
const ANTES: Record<string, string> = {
  zombie_pigman: 'zombified_piglin', snowman: 'snow_golem', villager_golem: 'iron_golem',
  evocation_illager: 'evoker', vindication_illager: 'vindicator', illusion_illager: 'illusioner',
  ender_crystal: 'end_crystal',
}

/** Sin variantes propias: la clave es el id (más `|baby` si es cría). */
const SIMPLES = new Set([
  'zombie', 'husk', 'drowned', 'frostbite', 'zombified_piglin', 'piglin', 'piglin_brute', 'skeleton', 'stray',
  'wither_skeleton', 'parched', 'pillager', 'vindicator', 'evoker', 'illusioner', 'witch', 'wandering_trader', 'giant',
  'creeper', 'spider', 'cave_spider', 'enderman', 'blaze', 'ghast', 'silverfish', 'endermite', 'vex', 'ravager',
  'warden', 'creaking', 'wither', 'ender_dragon', 'breeze', 'guardian', 'elder_guardian', 'hoglin', 'zoglin',
  'skeleton_horse', 'zombie_horse', 'sniffer', 'ocelot', 'polar_bear', 'strider', 'dolphin', 'squid', 'glow_squid',
  'happy_ghast', 'nautilus', 'tadpole', 'allay', 'cod', 'leash_knot', 'bamboo_raft', 'bamboo_chest_raft',
])

const txt = (v: unknown, def = ''): string => (typeof v === 'string' && v ? v.replace('minecraft:', '') : def)
const num = (v: unknown, def = 0): number => {
  const n = typeof v === 'string' ? NaN : Number(v)
  return v === undefined || v === null || !Number.isFinite(n) ? def : n
}
const si = (v: unknown, def = false): boolean => (v === undefined ? def : num(v) !== 0)
const de = (lista: string[], v: unknown, def = 0): string => lista[num(v, def)] ?? lista[def]
/** Los colores van como número o como nombre, según el mob y la versión. */
const color = (v: unknown, def: string): string =>
  typeof v === 'string' ? (COLORES.includes(txt(v)) ? txt(v) : def) : v === undefined ? def : COLORES[num(v)] ?? def
const sub = (v: unknown): NbtCompound => (v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) ? v as NbtCompound : {} as NbtCompound)

/** Lo que cambia el aspecto de cada mob: clave, tintes y tamaño. null = sin modelo. */
function aspecto(id: string, e: NbtCompound): { look: string; tintes?: string[]; k?: number } | null {
  const cria = num(e.Age) < 0 || si(e.IsBaby)
  const variante = txt(e.variant)
  const j = (...partes: (string | false)[]) => [id, ...partes.filter(Boolean), cria && 'baby'].filter(Boolean).join('|')

  if (SIMPLES.has(id)) return { look: j() }
  switch (id) {
    case 'villager':
    case 'zombie_villager': {
      const d = sub(e.VillagerData)
      const tipo = txt(d.type, 'plains'), prof = txt(d.profession, 'none')
      const sin = cria || prof === 'none' || prof === 'nitwit'
      return { look: j(tipo, !cria && prof, !sin && String(Math.min(5, Math.max(1, num(d.level, 1))))) }
    }
    case 'cow': case 'pig': case 'chicken': case 'frog': case 'zombie_nautilus':
      return { look: j(variante || 'temperate') }
    case 'mooshroom': return { look: j(txt(e.Type, 'red')) }
    case 'sheep': return { look: j(color(e.Color, 'white'), si(e.Sheared) && 'sheared') }
    case 'rabbit': {
      const nombre = typeof e.CustomName === 'string' ? e.CustomName.replace(/["']/g, '') : ''
      return { look: j(nombre === 'Toast' ? 'toast' : num(e.RabbitType) === 99 ? 'evil' : de(CONEJOS, e.RabbitType)) }
    }
    case 'goat': {
      const izq = si(e.HasLeftHorn, true), der = si(e.HasRightHorn, true)
      return { look: j(!izq && !der ? 'nohorns' : !izq ? 'noleft' : !der && 'noright') }
    }
    case 'horse': {
      const v = num(e.Variant)
      return { look: j(CABALLOS[(v & 255) % CABALLOS.length], MARCAS[((v >> 8) & 255) % MARCAS.length]) }
    }
    case 'donkey': case 'mule': return { look: j(!cria && si(e.ChestedHorse) && 'chest') }
    case 'llama': case 'trader_llama': return { look: j(de(LLAMAS, e.Variant), si(e.ChestedHorse) && 'chest') }
    case 'camel': case 'camel_husk': return { look: j(num(e.LastPoseTick) < 0 && 'sitting') }

    case 'wolf': case 'cat': {
      const manso = e.Owner !== undefined || e.OwnerUUID !== undefined
      const sentado = si(e.Sitting) && 'sitting'
      const tintes = [color(e.CollarColor, 'red')]
      if (id === 'cat') return { look: j(variante || 'black', manso && 'tame', sentado), tintes }
      const enfadado = num(e.anger_end_time) > 0 || num(e.AngerTime) > 0
      return { look: j(variante || 'pale', manso ? 'tame' : enfadado ? 'angry' : 'wild', sentado), tintes }
    }
    case 'fox': return { look: j(txt(e.Type, 'red'), si(e.Sleeping) ? 'sleeping' : si(e.Sitting) && 'sitting') }
    case 'panda': {
      // Los genes débil y marrón son recesivos: solo se ven si están los dos.
      const g = txt(e.MainGene, 'normal'), recesivo = g === 'brown' || g === 'weak'
      return { look: j(recesivo && g !== txt(e.HiddenGene, 'normal') ? 'normal' : g) }
    }
    case 'armadillo': return { look: j(['rolling', 'scared'].includes(txt(e.state)) && 'shell') }
    case 'turtle': return { look: j(!cria && si(e.has_egg ?? e.HasEgg) && 'egg') }
    case 'bee': return { look: j((num(e.anger_end_time) > 0 || num(e.AngerTime) > 0) && 'angry', si(e.HasNectar) && 'nectar', si(e.HasStung) && 'stung') }
    case 'parrot': return { look: j(de(LOROS, e.Variant), si(e.Sitting) && 'sitting') }
    case 'bat': return { look: j((num(e.BatFlags) & 1) === 1 && 'resting') }
    case 'axolotl': return { look: j(de(AJOLOTES, e.Variant)) }
    case 'salmon': return { look: j(txt(e.type, 'medium')) }
    case 'pufferfish': return { look: j(String(Math.min(2, Math.max(0, num(e.PuffState))))) }
    case 'tropical_fish': {
      const v = num(e.Variant)
      return {
        look: j(PECES[v & 1][(v >> 8) & 255] ?? 'kob'),
        tintes: [COLORES[(v >> 16) & 255] ?? 'white', COLORES[(v >> 24) & 255] ?? 'white'],
      }
    }

    // En el NBT el tamaño va contado desde 0.
    case 'slime': case 'magma_cube': return { look: id, k: num(e.Size) + 1 }
    case 'sulfur_cube': return { look: j(), k: num(e.Size) + 1 }
    case 'phantom': return { look: id, k: 1 + 0.15 * num(e.size ?? e.Size) }
    case 'shulker': {
      const cara = typeof e.AttachFace === 'string' ? txt(e.AttachFace) : de(CARAS, e.AttachFace)
      return { look: j(cara, color(e.Color, '')) }
    }
    case 'bogged': return { look: j(si(e.sheared) && 'sheared') }
    case 'iron_golem': {
      const vida = num(e.Health, 100) / 100
      return { look: j(vida < 0.25 ? 'high' : vida < 0.5 ? 'medium' : vida < 0.75 ? 'low' : 'none') }
    }
    case 'snow_golem': return { look: j(!si(e.Pumpkin, true) && 'sheared') }
    case 'copper_golem': return { look: j(txt(e.weather_state, 'unaffected')) }
    case 'mannequin': return { look: j(txt(sub(e.profile).model) === 'slim' ? 'slim' : 'wide') }

    case 'end_crystal': return { look: j(!si(e.ShowBottom, true) && 'nobottom') }
    case 'cushion': return { look: j(color(e.color, 'white')) }
    // Id genérico de antes de la 1.21.2, con la madera en Type.
    case 'boat': case 'chest_boat': {
      const madera = txt(e.Type, 'oak'), cofre = id === 'chest_boat' ? '_chest' : ''
      return { look: `${madera}${cofre}_${madera === 'bamboo' ? 'raft' : 'boat'}` }
    }
  }
  return /_boat$/.test(id) ? { look: id } : null
}

/** El atributo `scale`, que agranda o encoge a cualquier ser vivo. */
function escalaDe(e: NbtCompound): number {
  const lista = (e.attributes ?? e.Attributes) as unknown
  if (!Array.isArray(lista)) return 1
  for (const a of lista) {
    const id = txt(sub(a).id ?? sub(a).Name)
    if (id === 'scale' || id === 'generic.scale') return Math.min(16, Math.max(0.0625, num(sub(a).base ?? sub(a).Base, 1)))
  }
  return 1
}

/** Lee un mob de una entidad NBT; null si el id no es uno de los soportados. */
export function readMobMeta(e: NbtCompound): Omit<Mob, 'x' | 'y' | 'z'> | null {
  const crudo = txt(e.id ?? (e as Record<string, unknown>).Id)
  const id = ANTES[crudo] ?? crudo
  const a = aspecto(id, e)
  if (!a) return null
  const rot = e.Rotation as unknown
  let yaw = 0
  if (Array.isArray(rot) && rot.length >= 1) yaw = Number(rot[0])
  else if (ArrayBuffer.isView(rot) && (rot as Float32Array).length >= 1) yaw = (rot as Float32Array)[0]
  if (!Number.isFinite(yaw)) yaw = 0
  // El shulker va pegado al bloque y no gira; el cojín, de cuarto en cuarto.
  if (id === 'shulker') yaw = 0
  if (id === 'cushion') yaw = Math.round(yaw / 90) * 90
  const escala = (a.k ?? 1) * escalaDe(e)
  return { look: a.look, tintes: a.tintes, yaw, escala: escala === 1 ? undefined : escala }
}
