// Parser del formato Litematica (.litematic).
//
// Estructura: { Metadata, Regions: { <nombre>: { Position, Size, BlockStatePalette,
// BlockStates, ... } } }. Cada región guarda los bloques en un "LitematicaBitArray":
// un array de longs donde cada celda ocupa `bits` bits EMPAQUETADOS DE FORMA CONTIGUA
// (los valores pueden cruzar el límite entre dos longs — distinto del formato de chunk
// de Minecraft 1.16+).
//
// Se lee según se descomprime (nbtStream.ts): los BlockStates pasan directos a
// secciones (blockGrid.ts) sin guardarse nunca enteros. Antes se hacía con BigInt,
// celda a celda, sobre el array completo; ahora con palabras de 32 bits, y los tramos
// de aire se saltan de golpe.

import { NbtCompound, NbtValue } from './nbt'
import { NbtStream } from './nbtStream'
import { BlockGrid, GridBuilder } from './blockGrid'
import { normalizeLegacyBlockState } from './legacyBlocks'
import { BlockState, SchematicModel, ContainerInfo, SignText, ItemFrame, Minecart, ArmorStand, cellIndex, isAir, readContainerItems, readSignText, readItemFrameMeta, readMinecartMeta, readArmorStandMeta, readMovingPiston, readSkullTexture, expandSkullPalette, Boat, readBoatMeta, Mob, readMobMeta } from './types'

// Lo que interesa de cada tile entity y de cada entidad, según se leen (el resto se
// tira: Space Valkyria trae 42.264 y 7.291). Con las coordenadas de la región: las del
// volumen no se saben hasta haber leído todas.
interface TileInfo {
  x: number; y: number; z: number
  items: ContainerInfo | null; sign: SignText | null; moved: BlockState | null; skin: string | null
}
interface EntityInfo {
  px: number; py: number; pz: number
  frame: ReturnType<typeof readItemFrameMeta>; cart: ReturnType<typeof readMinecartMeta>
  stand: ReturnType<typeof readArmorStandMeta>; boat: ReturnType<typeof readBoatMeta>; mob: ReturnType<typeof readMobMeta>
}

interface RegionData {
  pos?: NbtCompound
  size?: NbtCompound                          // con signo
  palette?: BlockState[]
  /** BlockStates de la región, con los índices de su propia paleta. */
  grid?: BlockGrid
  /** Los BlockStates venían antes que el tamaño o la paleta: hacen falta otra pasada. */
  late: boolean
  tiles: TileInfo[]
  entities: EntityInfo[]
}

/**
 * Lee un .litematic clave a clave. Si los BlockStates de alguna región vienen antes
 * que su tamaño o su paleta, no se pueden decodificar: `again` queda a true y hay que
 * pasarle el archivo otra vez (ya con lo demás leído).
 */
export class LitematicReader {
  private name = 'Schematic'
  private author: string | undefined
  private readonly regions = new Map<string, RegionData>()
  private second = false
  found = false

  /** Han llegado bloques sin poder decodificarse aún: habrá segunda pasada. */
  get late(): boolean { return [...this.regions.values()].some((r) => r.late) }
  get again(): boolean { return [...this.regions.values()].some((r) => r.late && !r.grid && !!r.size && !!r.palette) }

  startSecondPass(): void { this.second = true }

  metadata(m: NbtValue): void {
    const c = m as NbtCompound
    if (typeof c?.Name === 'string') this.name = c.Name
    if (typeof c?.Author === 'string') this.author = c.Author
  }

  async readRegions(s: NbtStream, type: number): Promise<void> {
    if (type !== 10) return s.skip(type)
    this.found = true
    await s.compound(async (name, t) => {
      if (t !== 10) return s.skip(t)
      let r = this.regions.get(name)
      if (!r) { r = { late: false, tiles: [], entities: [] }; this.regions.set(name, r) }
      const reg = r
      await s.compound((key, kt) => this.regionKey(s, reg, key, kt))
    })
  }

  private async regionKey(s: NbtStream, r: RegionData, key: string, type: number): Promise<void> {
    if (key === 'BlockStates' && type === 12) {
      if (r.grid) return s.skip(type)
      if (!r.size || !r.palette) { r.late = true; return s.skip(type) }
      const w = Math.abs(Number(r.size.x)), h = Math.abs(Number(r.size.y)), l = Math.abs(Number(r.size.z))
      r.grid = await readBitArray(s, w, h, l, Math.max(2, ceilLog2(r.palette.length)))
      return
    }
    if (this.second) return s.skip(type)
    if (key === 'Position' && type === 10) r.pos = (await s.value(type)) as NbtCompound
    else if (key === 'Size' && type === 10) r.size = (await s.value(type)) as NbtCompound
    else if (key === 'BlockStatePalette' && type === 9) {
      const palette: BlockState[] = []
      await s.list(type, (v) => palette.push(toBlockState(v as NbtCompound)))
      r.palette = palette
    } else if (key === 'TileEntities') await s.list(type, (v) => { const t = tileInfo(v); if (t) r.tiles.push(t) })
    else if (key === 'Entities') await s.list(type, (v) => { const e = entityInfo(v); if (e) r.entities.push(e) })
    else await s.skip(type)
  }

  finish(): SchematicModel {
    if (!this.found) throw new Error('No es un .litematic válido (falta Regions)')

    // ── Esquina mínima de cada región en espacio global ──
    const regions = []
    for (const r of this.regions.values()) {
      if (!r.pos || !r.size || !r.palette || !r.grid) continue
      const sizeX = Number(r.size.x), sizeY = Number(r.size.y), sizeZ = Number(r.size.z)
      const posX = Number(r.pos.x), posY = Number(r.pos.y), posZ = Number(r.pos.z)
      regions.push({
        posX, posY, posZ, absX: Math.abs(sizeX), absY: Math.abs(sizeY), absZ: Math.abs(sizeZ),
        // Con tamaño negativo la región se extiende hacia el negativo desde Position.
        minX: sizeX >= 0 ? posX : posX + sizeX + 1,
        minY: sizeY >= 0 ? posY : posY + sizeY + 1,
        minZ: sizeZ >= 0 ? posZ : posZ + sizeZ + 1,
        palette: r.palette, grid: r.grid, tiles: r.tiles, entities: r.entities,
      })
    }

    if (regions.length === 0) throw new Error('El .litematic no tiene regiones con bloques')

    // ── Caja global que engloba todas las regiones ──
    let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity
    let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity
    for (const r of regions) {
      gMinX = Math.min(gMinX, r.minX); gMaxX = Math.max(gMaxX, r.minX + r.absX)
      gMinY = Math.min(gMinY, r.minY); gMaxY = Math.max(gMaxY, r.minY + r.absY)
      gMinZ = Math.min(gMinZ, r.minZ); gMaxZ = Math.max(gMaxZ, r.minZ + r.absZ)
    }
    const width = gMaxX - gMinX
    const height = gMaxY - gMinY
    const length = gMaxZ - gMinZ

    // ── Paleta global: índice 0 reservado para aire (las celdas sin escribir quedan a 0) ──
    const palette: BlockState[] = [{ name: 'minecraft:air' }]
    const globalKeyToIndex = new Map<string, number>([['minecraft:air', 0]])
    const containers = new Map<number, ContainerInfo>()
    const signs = new Map<number, SignText>()
    const itemFrames: ItemFrame[] = []
    const minecarts: Minecart[] = []
    const armorStands: ArmorStand[] = []
    const boats: Boat[] = []
    const mobs: Mob[] = []
    const movedBlocks = new Map<number, BlockState>()   // celdas moving_piston → bloque real que mueve
    const skullTex = new Map<number, string>()          // celdas de cabeza de jugador → hash de su skin

    for (const r of regions) {
      // Mapa índice local -> índice global de la paleta de esta región. Lo que no
      // está en la paleta (0 = aire o fuera de rango) se queda en 0.
      const localToGlobal = new Uint16Array(65536)
      for (let i = 1; i < r.palette.length; i++) {
        const bs = r.palette[i]
        if (isAir(bs.name)) continue
        const key = paletteKey(bs)
        let gi = globalKeyToIndex.get(key)
        if (gi === undefined) {
          gi = palette.length
          palette.push(bs)
          globalKeyToIndex.set(key, gi)
        }
        localToGlobal[i] = gi
      }
      r.grid.remap(localToGlobal)
    }

    // Una sola región que ocupa todo el volumen (lo normal) ya es el volumen.
    const only = regions.length === 1 ? regions[0].grid : null
    const blocks = only ?? mergeRegions(width, height, length, regions.map((r) => ({
      x: r.minX - gMinX, y: r.minY - gMinY, z: r.minZ - gMinZ, grid: r.grid,
    })))

    for (const r of regions) {
      const offX = r.minX - gMinX, offY = r.minY - gMinY, offZ = r.minZ - gMinZ
      // Tile entities (inventario / carteles): x/y/z son locales a la región (0-based).
      for (const te of r.tiles) {
        const gx = offX + te.x, gy = offY + te.y, gz = offZ + te.z
        if (gx < 0 || gx >= width || gy < 0 || gy >= height || gz < 0 || gz >= length) continue
        const cell = cellIndex(width, length, gx, gy, gz)
        if (te.items) containers.set(cell, te.items)
        if (te.sign) signs.set(cell, te.sign)
        if (te.moved) movedBlocks.set(cell, te.moved)
        if (te.skin) skullTex.set(cell, te.skin)
      }

      // Entidades: item frames y minecarts (Pos relativa a la región → celda global).
      for (const e of r.entities) {
        // El Pos de las entidades es relativo a Position de la región (puede ser
        // negativo si Size es negativo). Mundo = Position + Pos; global = mundo - gMin.
        // fx/fy/fz = posición fraccionaria (exacta); gx/gy/gz = celda para el culling.
        const fx = (r.posX + e.px) - gMinX
        const fy = (r.posY + e.py) - gMinY
        const fz = (r.posZ + e.pz) - gMinZ
        const gx = Math.floor(fx), gy = Math.floor(fy), gz = Math.floor(fz)
        if (gx < 0 || gx >= width || gy < 0 || gy >= height || gz < 0 || gz >= length) continue
        if (e.frame) itemFrames.push({ x: gx, y: gy, z: gz, ...e.frame })
        else if (e.cart) minecarts.push({ x: fx, y: fy, z: fz, ...e.cart })
        else if (e.stand) armorStands.push({ x: fx, y: fy, z: fz, ...e.stand })
        else if (e.boat) boats.push({ x: fx, y: fy, z: fz, ...e.boat })
        else if (e.mob) mobs.push({ x: fx, y: fy, z: fz, ...e.mob })
      }
    }

    // moving_piston: sustituye cada uno por el bloque real que está siendo movido
    // (o la cabeza del pistón), leído de su block entity. Así se pinta con la
    // textura correcta en vez de un cubo sin textura.
    for (const [cell, bs] of movedBlocks) {
      if (isAir(bs.name)) { blocks.setAt(cell, 0); continue }
      const key = paletteKey(bs)
      let gi = globalKeyToIndex.get(key)
      if (gi === undefined) {
        gi = palette.length
        palette.push(bs)
        globalKeyToIndex.set(key, gi)
      }
      blocks.setAt(cell, gi)
    }

    // Cabezas de jugador con skin propio: a cada celda se le asigna una entrada de
    // paleta sintética (clon del player_head + `skin` = key del atlas dinámico), una
    // por skin distinto, para que el skin real se pinte por la vía normal del mesh.
    const skins = expandSkullPalette(skullTex, blocks, palette)

    // Recuento de bloques no-aire sobre el resultado final (robusto ante solapes)
    const totalBlocks = blocks.cells - blocks.counts(palette.length)[0]

    return { name: this.name, author: this.author, width, height, length, palette, blocks, totalBlocks, source: 'litematic', containers, signs, itemFrames, minecarts, armorStands, boats, mobs, skins }
  }
}

function plain(v: NbtValue): NbtCompound | null {
  return v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) ? (v as NbtCompound) : null
}

function tileInfo(raw: NbtValue): TileInfo | null {
  const te = plain(raw)
  if (!te) return null
  const items = readContainerItems(te), sign = readSignText(te), moved = readMovingPiston(te), skin = readSkullTexture(te)
  if (!items && !sign && !moved && !skin) return null
  return { x: Number(te.x), y: Number(te.y), z: Number(te.z), items, sign, moved, skin }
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
  let px: number, py: number, pz: number
  if (Array.isArray(p) && p.length >= 3) { px = Number(p[0]); py = Number(p[1]); pz = Number(p[2]) }
  else if (ArrayBuffer.isView(p) && (p as Float64Array).length >= 3) { const a = p as Float64Array; px = a[0]; py = a[1]; pz = a[2] }
  else if (e.TileX !== undefined) { px = Number(e.TileX); py = Number(e.TileY); pz = Number(e.TileZ) }
  else return null
  return { px, py, pz, frame, cart, stand, boat, mob }
}

// Junta varias regiones en un volumen: donde se solapan manda la última, y su aire no
// borra nada.
function mergeRegions(width: number, height: number, length: number, parts: { x: number; y: number; z: number; grid: BlockGrid }[]): BlockGrid {
  const b = new GridBuilder(width, height, length)
  for (let sy = 0; sy < b.grid.sy; sy++) {
    const ya = sy << 4, yb = Math.min(height, ya + 16) - 1
    let any = false
    for (const p of parts) {
      const y0 = Math.max(ya, p.y), y1 = Math.min(yb, p.y + p.grid.height - 1)
      if (y0 > y1) continue
      any = true
      p.grid.readBox(0, y0 - p.y, 0, p.grid.width - 1, y1 - p.y, p.grid.length - 1,
        b.slab, ((y0 - ya) * length + p.z) * width + p.x, width, width * length, true)
    }
    if (any) b.flushSlab(sy)
  }
  return b.finish()
}

/**
 * LitematicaBitArray (empaquetado contiguo de `bits` bits, longs big-endian) directo
 * a secciones. Orden interno de Litematica: idx = (y*absZ + z)*absX + x.
 */
async function readBitArray(s: NbtStream, w: number, h: number, l: number, bits: number): Promise<BlockGrid> {
  const longs = await s.i32()
  const g = new GridBuilder(w, h, l)
  const mask = bits >= 32 ? -1 : (1 << bits) - 1
  // Bits que quedan por usar de lo ya leído, los de menos peso primero.
  let acc = 0, have = 0
  const word = (v: number): void => {
    if (v === 0 && acc === 0) {
      // Aire seguido: cuántas celdas enteras salen de golpe.
      const total = have + 32, n = (total / bits) | 0
      g.skip(n)
      have = total - n * bits
      return
    }
    let left = 32
    if (have) {
      const need = bits - have
      g.push((acc | (v << have)) & mask)
      v = need === 32 ? 0 : v >>> need
      left -= need
    }
    while (left >= bits) { g.push(v & mask); v >>>= bits; left -= bits }
    acc = v; have = left
  }
  await s.bulk(longs * 8, 8, (b, from, to) => {
    const end = from + ((to - from) & ~7)
    for (let i = from; i < end; i += 8) {
      if (g.full) break
      // Cada long va en big-endian: su mitad de menos peso son los 4 últimos bytes.
      word(((b[i + 4] << 24) | (b[i + 5] << 16) | (b[i + 6] << 8) | b[i + 7]) >>> 0)
      word(((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0)
    }
    return end - from
  })
  return g.finish()
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function toBlockState(p: NbtCompound): BlockState {
  const name = String(p.Name)
  const props = p.Properties as NbtCompound | undefined
  if (!props) return normalizeLegacyBlockState({ name })
  const properties: Record<string, string> = {}
  for (const k of Object.keys(props)) properties[k] = String(props[k])
  return normalizeLegacyBlockState({ name, properties })
}

function paletteKey(b: BlockState): string {
  if (!b.properties) return b.name
  const keys = Object.keys(b.properties).sort()
  return b.name + '[' + keys.map((k) => `${k}=${b.properties![k]}`).join(',') + ']'
}

function ceilLog2(n: number): number {
  let bits = 0
  let v = n - 1
  while (v > 0) { bits++; v >>= 1 }
  return bits
}
