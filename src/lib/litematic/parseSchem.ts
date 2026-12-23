// Parser del formato Sponge Schematic (.schem), usado por WorldEdit/FAWE.
//
// v2: en la raíz están Width/Height/Length, Palette (mapa "id"->int) y BlockData
//     (byte array de varints).
// v3: todo cuelga de un compound "Schematic", y Palette/Data están dentro de "Blocks".
// El orden de BlockData es idx = (y*length + z)*width + x, igual que nuestro canónico.
//
// Como el .litematic, se lee según se descomprime y los bloques pasan directos a
// secciones (ver nbtStream.ts y blockGrid.ts).

import { NbtCompound, NbtValue } from './nbt'
import { NbtStream } from './nbtStream'
import { BlockGrid, GridBuilder } from './blockGrid'
import { BlockState, SchematicModel, ContainerInfo, SignText, ItemFrame, Minecart, ArmorStand, cellIndex, isAir, readContainerItems, readSignText, readItemFrameMeta, readMinecartMeta, readArmorStandMeta, readMovingPiston, readSkullTexture, expandSkullPalette, Boat, readBoatMeta, Mob, readMobMeta } from './types'
import { normalizeLegacyBlockState } from './legacyBlocks'

interface TileInfo {
  x: number; y: number; z: number
  items: ContainerInfo | null; sign: SignText | null; skin: string | null; moved: BlockState | null
}
interface EntityInfo {
  fx: number; fy: number; fz: number
  frame: ReturnType<typeof readItemFrameMeta>; cart: ReturnType<typeof readMinecartMeta>
  stand: ReturnType<typeof readArmorStandMeta>; boat: ReturnType<typeof readBoatMeta>; mob: ReturnType<typeof readMobMeta>
}
// Paleta y datos según dónde estuvieran: dentro de "Blocks" (v3) o en la raíz (v2).
interface Source { palette?: NbtCompound; grid?: BlockGrid; tiles?: TileInfo[]; entities?: EntityInfo[] }

const SIZE_KEYS = new Set(['Width', 'Height', 'Length'])

/**
 * Lee un .schem clave a clave. Si los datos vienen antes que las medidas, `again`
 * queda a true y hay que pasarle el archivo otra vez.
 */
export class SchemReader {
  private dims: Record<string, number> = {}
  private name = 'Schematic'
  private author: string | undefined
  private readonly v2: Source & { legacyTiles?: TileInfo[] } = {}
  private readonly v3: Source = {}
  private late = false
  private second = false
  /** Si ha salido alguna clave de este formato. */
  found = false

  get again(): boolean { return this.late && !this.second && !!this.dims.Width && !!this.dims.Height && !!this.dims.Length }

  startSecondPass(): void { this.second = true }

  metadata(m: NbtValue): void {
    const c = m as NbtCompound
    if (typeof c?.Name === 'string') this.name = c.Name
    if (typeof c?.Author === 'string') this.author = c.Author
  }

  /** Lee una clave de la raíz (o de "Schematic"). false = no es de este formato y no la ha tocado. */
  async key(s: NbtStream, key: string, type: number): Promise<boolean> {
    if (key === 'Schematic' && type === 10) {
      this.found = true
      await s.compound(async (k, t) => { if (!(await this.key(s, k, t))) await s.skip(t) })
      return true
    }
    if (key === 'Blocks' && type === 10) {
      this.found = true
      await s.compound(async (k, t) => {
        if (k === 'Palette' || k === 'Data' || k === 'BlockEntities' || k === 'Entities') await this.source(s, this.v3, k, t)
        else await s.skip(t)
      })
      return true
    }
    if (SIZE_KEYS.has(key) || key === 'Palette' || key === 'BlockData') this.found = true
    if (this.second && key !== 'BlockData') return false
    if (SIZE_KEYS.has(key)) { this.dims[key] = Number(await s.value(type)); return true }
    if (key === 'Metadata' && type === 10) {
      this.metadata(await s.value(type))
      return true
    }
    if (key === 'Palette' || key === 'BlockData' || key === 'BlockEntities' || key === 'Entities') {
      await this.source(s, this.v2, key === 'BlockData' ? 'Data' : key, type)
      return true
    }
    if (key === 'TileEntities') {
      const out: TileInfo[] = []
      await s.list(type, (v) => { const t = tileInfo(v); if (t) out.push(t) })
      this.v2.legacyTiles = out
      return true
    }
    return false
  }

  private async source(s: NbtStream, o: Source, key: string, type: number): Promise<void> {
    if (key === 'Data') {
      if (type !== 7 || o.grid) return s.skip(type)
      const { Width, Height, Length } = this.dims
      if (!Width || !Height || !Length) { this.late = true; return s.skip(type) }
      o.grid = await readVarints(s, Width, Height, Length)
      return
    }
    if (this.second) return s.skip(type)
    if (key === 'Palette' && type === 10) o.palette = (await s.value(type)) as NbtCompound
    else if (key === 'BlockEntities') {
      const out: TileInfo[] = o.tiles = []
      await s.list(type, (v) => { const t = tileInfo(v); if (t) out.push(t) })
    } else if (key === 'Entities') {
      const out: EntityInfo[] = o.entities = []
      await s.list(type, (v) => { const e = entityInfo(v); if (e) out.push(e) })
    } else await s.skip(type)
  }

  finish(): SchematicModel {
    const width = this.dims.Width, height = this.dims.Height, length = this.dims.Length
    if (!width || !height || !length) {
      throw new Error('No es un .schem válido (faltan dimensiones)')
    }

    // Palette + datos de bloque (v3 bajo "Blocks", v2 en la raíz)
    const src: Source = this.v3.palette || this.v3.grid ? this.v3 : this.v2
    const paletteComp = src.palette, blocks = src.grid
    if (!paletteComp || !blocks) {
      throw new Error('.schem sin Palette/BlockData')
    }

    // Paleta: id (int) -> block state
    let maxId = 0
    for (const k of Object.keys(paletteComp)) maxId = Math.max(maxId, Number(paletteComp[k]))
    const palette: BlockState[] = new Array(maxId + 1)
    for (const k of Object.keys(paletteComp)) {
      palette[Number(paletteComp[k])] = parseBlockString(k)
    }
    for (let i = 0; i < palette.length; i++) {
      if (!palette[i]) palette[i] = { name: 'minecraft:air' }
    }

    // Lo que se sale de la paleta cuenta como la entrada 0.
    const map = new Uint16Array(65536)
    for (let i = 0; i < Math.min(65536, palette.length); i++) map[i] = i
    blocks.remap(map)

    let totalBlocks = 0
    const n = blocks.counts(palette.length)
    for (let i = 0; i < palette.length; i++) if (!isAir(palette[i].name)) totalBlocks += n[i]

    // Block entities con inventario. v3: Blocks.BlockEntities; v2: BlockEntities en
    // la raíz; legado: TileEntities. La posición va en `Pos` (int[x,y,z]) o x/y/z.
    const containers = new Map<number, ContainerInfo>()
    const signs = new Map<number, SignText>()
    const skullTex = new Map<number, string>()   // celdas de cabeza de jugador → hash de su skin
    // Clave para deduplicar en la paleta al sustituir moving_piston por su bloque real.
    const bkey = (bs: BlockState) => bs.name + (bs.properties ? '|' + Object.entries(bs.properties).sort().map(([k, v]) => `${k}=${v}`).join(',') : '')
    const keyToIdx = new Map<string, number>()
    for (let i = 0; i < palette.length; i++) keyToIdx.set(bkey(palette[i]), i)
    for (const te of this.v3.tiles ?? this.v2.tiles ?? this.v2.legacyTiles ?? []) {
      const { x, y, z } = te
      if (!Number.isFinite(x) || x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= length) continue
      const cell = cellIndex(width, length, x, y, z)
      if (te.items) containers.set(cell, te.items)
      if (te.sign) signs.set(cell, te.sign)
      if (te.skin) skullTex.set(cell, te.skin)
      // moving_piston → pinta el bloque real que está siendo movido.
      const moved = te.moved
      if (moved) {
        if (isAir(moved.name)) { blocks.setAt(cell, 0) }
        else {
          const k = bkey(moved)
          let gi = keyToIdx.get(k)
          if (gi === undefined) { gi = palette.length; palette.push(moved); keyToIdx.set(k, gi) }
          blocks.setAt(cell, gi)
        }
      }
    }

    // Entidades (item frames y minecarts). En .schem el Pos es relativo al origen.
    const itemFrames: ItemFrame[] = []
    const minecarts: Minecart[] = []
    const armorStands: ArmorStand[] = []
    const boats: Boat[] = []
    const mobs: Mob[] = []
    for (const e of this.v3.entities ?? this.v2.entities ?? []) {
      const { fx, fy, fz } = e
      // fx/fy/fz = posición fraccionaria (exacta); x/y/z = celda para el culling.
      const x = Math.floor(fx), y = Math.floor(fy), z = Math.floor(fz)
      if (x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= length) continue
      if (e.frame) itemFrames.push({ x, y, z, ...e.frame })
      else if (e.cart) minecarts.push({ x: fx, y: fy, z: fz, ...e.cart })
      else if (e.stand) armorStands.push({ x: fx, y: fy, z: fz, ...e.stand })
      else if (e.boat) boats.push({ x: fx, y: fy, z: fz, ...e.boat })
      else if (e.mob) mobs.push({ x: fx, y: fy, z: fz, ...e.mob })
    }

    // Cabezas de jugador con skin propio → entradas de paleta sintéticas.
    const skins = expandSkullPalette(skullTex, blocks, palette)

    return { name: this.name, author: this.author, width, height, length, palette, blocks, totalBlocks, source: 'schem', containers, signs, itemFrames, minecarts, armorStands, boats, mobs, skins }
  }
}

function plain(v: NbtValue): NbtCompound | null {
  return v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) ? (v as NbtCompound) : null
}

function tileInfo(raw: NbtValue): TileInfo | null {
  const be = plain(raw)
  if (!be) return null
  const items = readContainerItems(be), sign = readSignText(be), skin = readSkullTexture(be), moved = readMovingPiston(be)
  if (!items && !sign && !skin && !moved) return null
  const pos = be.Pos
  if (ArrayBuffer.isView(pos) && (pos as Int32Array).length >= 3) {
    const p = pos as Int32Array
    return { x: p[0], y: p[1], z: p[2], items, sign, skin, moved }
  }
  return { x: Number(be.x), y: Number(be.y), z: Number(be.z), items, sign, skin, moved }
}

function entityInfo(raw: NbtValue): EntityInfo | null {
  const e = plain(raw)
  if (!e) return null
  const frame = readItemFrameMeta(e)
  const cart   = frame ? null : readMinecartMeta(e)
  const stand  = frame || cart ? null : readArmorStandMeta(e)
  const boat   = frame || cart || stand ? null : readBoatMeta(e)
  const mob    = frame || cart || stand || boat ? null : readMobMeta(e)
  if (!frame && !cart && !stand && !boat && !mob) return null
  const p = e.Pos as unknown
  let fx: number, fy: number, fz: number
  if (Array.isArray(p) && p.length >= 3) { fx = Number(p[0]); fy = Number(p[1]); fz = Number(p[2]) }
  else if (ArrayBuffer.isView(p) && (p as Float64Array).length >= 3) { const a = p as Float64Array; fx = a[0]; fy = a[1]; fz = a[2] }
  else return null
  return { fx, fy, fz, frame, cart, stand, boat, mob }
}

// Varints (7 bits por byte, el de menos peso primero) directos a secciones.
async function readVarints(s: NbtStream, w: number, h: number, l: number): Promise<BlockGrid> {
  const n = await s.i32()
  const g = new GridBuilder(w, h, l)
  let value = 0, shift = 0, left = w * h * l
  await s.bulk(n, 1, (b, from, to) => {
    for (let i = from; i < to && left > 0; i++) {
      const c = b[i]
      if (shift === 0 && c < 128) { g.push(c); left--; continue }
      value |= (c & 0x7f) << shift
      shift += 7
      if (c & 0x80) continue
      g.push(value > 65535 ? 0 : value)
      left--; value = 0; shift = 0
    }
    return to - from
  })
  return g.finish()
}

/** "minecraft:stone[facing=north,half=top]" -> { name, properties } */
function parseBlockString(s: string): BlockState {
  const br = s.indexOf('[')
  if (br === -1) return normalizeLegacyBlockState({ name: s })
  const name = s.slice(0, br)
  const inner = s.endsWith(']') ? s.slice(br + 1, -1) : s.slice(br + 1)
  const properties: Record<string, string> = {}
  for (const pair of inner.split(',')) {
    const eq = pair.indexOf('=')
    if (eq > 0) properties[pair.slice(0, eq)] = pair.slice(eq + 1)
  }
  return normalizeLegacyBlockState({ name, properties })
}
