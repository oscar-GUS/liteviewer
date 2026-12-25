// Volumen de bloques por secciones de 16x16x16.
//
// Antes el modelo era un Uint16Array con todas las celdas, aire incluido: 2 bytes
// por celda en el hilo principal y otros 2 en la copia del worker. Space Valkyria
// (1542x256x1155, 456 M de celdas, 11,4 M de bloques) pedía 912 MB dos veces y no se
// podía ni abrir. Aquí cada sección guarda solo lo que tiene:
// - Una sola cosa (casi siempre aire): nada más que su valor en `meta`.
// - Hasta 16 entradas de paleta distintas: 4 bits por celda y su paleta local.
// - Hasta 256: 8 bits. Más: los 16 bits de siempre.
// Las secciones van en páginas de 1 MB, así mandarlo a un worker es copiar unas
// decenas de búferes y no miles de arrays sueltos.
//
// Dentro de la sección el orden es (y, z, x), como el del volumen entero.

const PAGE = 1 << 20
const SEC = 4096
// Bytes por sección según su tipo: paleta local más datos.
const SIZE = [0, 32 + 2048, 512 + 4096, 8192]
const K_UNIFORM = 0, K_4 = 1, K_8 = 2, K_16 = 3

/** Lo que viaja entre hilos (clonable; las páginas se pueden transferir). */
export interface BlockGridData {
  width: number; height: number; length: number
  /** Por sección: tipo en los 2 bits bajos; el resto, su valor (una sola cosa) o su sitio (en bloques de 16 bytes). */
  meta: Uint32Array
  pages: ArrayBuffer[]
  used: number
}

/** Volumen con cada celda en un array plano, como lo dan algunos conversores. */
export type DenseBlocks = Uint16Array

export class BlockGrid implements BlockGridData {
  readonly width: number
  readonly height: number
  readonly length: number
  /** Secciones en cada eje. */
  readonly sx: number
  readonly sy: number
  readonly sz: number
  readonly meta: Uint32Array
  readonly pages: ArrayBuffer[]
  used: number
  private u8: Uint8Array[]
  private u16: Uint16Array[]

  constructor(width: number, height: number, length: number, data?: BlockGridData) {
    this.width = width; this.height = height; this.length = length
    this.sx = (width + 15) >> 4; this.sy = (height + 15) >> 4; this.sz = (length + 15) >> 4
    this.meta = data?.meta ?? new Uint32Array(this.sx * this.sy * this.sz)
    this.pages = data?.pages ?? []
    this.used = data?.used ?? 0
    this.u8 = this.pages.map((p) => new Uint8Array(p))
    this.u16 = this.pages.map((p) => new Uint16Array(p))
  }

  /** Lo que ha llegado de otro hilo, con sus métodos. */
  static revive(d: BlockGridData): BlockGrid {
    return d instanceof BlockGrid ? d : new BlockGrid(d.width, d.height, d.length, d)
  }

  /** Desde un volumen plano en orden canónico ((y * L + z) * W + x). */
  static fromDense(width: number, height: number, length: number, blocks: DenseBlocks): BlockGrid {
    const b = new GridBuilder(width, height, length)
    const layer = width * length
    for (let y = 0; y < height; y += 16) {
      const n = Math.min(16, height - y) * layer
      b.slab.set(blocks.subarray(y * layer, y * layer + n))
      b.flushSlab(y >> 4)
    }
    return b.finish()
  }

  /** Los campos sueltos, para mandarlo a otro hilo. */
  toData(): BlockGridData {
    return { width: this.width, height: this.height, length: this.length, meta: this.meta, pages: this.pages, used: this.used }
  }

  /** Celdas del volumen (ancho x alto x largo). */
  get cells(): number { return this.width * this.height * this.length }
  /** Memoria que ocupa. */
  get bytes(): number { return this.meta.byteLength + this.pages.reduce((n, p) => n + p.byteLength, 0) }

  get(x: number, y: number, z: number): number {
    const m = this.meta[((y >> 4) * this.sz + (z >> 4)) * this.sx + (x >> 4)]
    const k = m & 3
    if (k === K_UNIFORM) return m >>> 2
    const i = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15)
    const at = (m >>> 2) * 16, page = Math.floor(at / PAGE), o = at % PAGE
    if (k === K_16) return this.u16[page][(o >> 1) + i]
    if (k === K_8) return this.u16[page][(o >> 1) + this.u8[page][o + 512 + i]]
    const b = this.u8[page][o + 32 + (i >> 1)]
    return this.u16[page][(o >> 1) + (i & 1 ? b >> 4 : b & 15)]
  }

  /** Por índice canónico de celda ((y * L + z) * W + x). */
  at(cell: number): number {
    const x = cell % this.width, r = (cell - x) / this.width, z = r % this.length
    return this.get(x, (r - z) / this.length, z)
  }

  setAt(cell: number, v: number): void {
    const x = cell % this.width, r = (cell - x) / this.width, z = r % this.length
    this.set(x, (r - z) / this.length, z, v)
  }

  /**
   * Cambia una celda. Es para retoques sueltos al leer el archivo (bloques en
   * movimiento, cabezas con skin): si la sección no tiene ese valor en su paleta
   * local, se vuelve a guardar entera.
   */
  set(x: number, y: number, z: number, v: number): void {
    const s = ((y >> 4) * this.sz + (z >> 4)) * this.sx + (x >> 4)
    const m = this.meta[s], k = m & 3
    const i = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15)
    const at = (m >>> 2) * 16, page = Math.floor(at / PAGE), o = at % PAGE
    if (k === K_UNIFORM && m >>> 2 === v) return
    if (k === K_16) { this.u16[page][(o >> 1) + i] = v; return }
    if (k === K_4 || k === K_8) {
      const n = k === K_4 ? 16 : 256, pal = this.u16[page]
      for (let j = 0; j < n; j++) {
        if (pal[(o >> 1) + j] !== v) continue
        if (k === K_8) this.u8[page][o + 512 + i] = j
        else {
          const b = o + 32 + (i >> 1), a = this.u8[page]
          a[b] = i & 1 ? (a[b] & 15) | (j << 4) : (a[b] & 240) | j
        }
        return
      }
    }
    const tmp = new Uint16Array(SEC)
    this.section(s, tmp)
    tmp[i] = v
    this.store(s, tmp, 4096)
  }

  /** Valor de la sección si es toda de lo mismo, o -1. */
  uniform(s: number): number {
    const m = this.meta[s]
    return (m & 3) === K_UNIFORM ? m >>> 2 : -1
  }

  /**
   * Entradas de paleta que puede tener la sección, en `out` (devuelve cuántas), sin
   * recorrer sus celdas. -1 si es de 16 bits: esa no lleva paleta local.
   */
  sectionValues(s: number, out: Uint16Array): number {
    const m = this.meta[s], k = m & 3
    if (k === K_UNIFORM) { out[0] = m >>> 2; return 1 }
    if (k === K_16) return -1
    const at = (m >>> 2) * 16, page = Math.floor(at / PAGE), o = (at % PAGE) >> 1, n = k === K_4 ? 16 : 256
    for (let j = 0; j < n; j++) out[j] = this.u16[page][o + j]
    return n
  }

  /** La sección entera en `out` (4096 celdas, orden y, z, x). */
  section(s: number, out: Uint16Array): void {
    const m = this.meta[s], k = m & 3
    if (k === K_UNIFORM) { out.fill(m >>> 2, 0, SEC); return }
    const at = (m >>> 2) * 16, page = Math.floor(at / PAGE), o = at % PAGE, p = o >> 1
    const u8 = this.u8[page], u16 = this.u16[page]
    if (k === K_16) { out.set(u16.subarray(p, p + SEC)); return }
    if (k === K_8) { for (let i = 0, d = o + 512; i < SEC; i++) out[i] = u16[p + u8[d + i]]; return }
    for (let i = 0, d = o + 32; i < SEC; i += 2, d++) { const b = u8[d]; out[i] = u16[p + (b & 15)]; out[i + 1] = u16[p + (b >> 4)] }
  }

  /**
   * Copia la caja [x0..x1] x [y0..y1] x [z0..z1] (incluidos, dentro del volumen) a
   * `out`: la celda (x0, y0, z0) va en `at0`, con `strideZ` entre filas y `strideY`
   * entre capas. `over`: deja como está lo que aquí sea 0 (para juntar regiones).
   */
  readBox(
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    out: Uint16Array, at0: number, strideZ: number, strideY: number, over = false,
  ): void {
    for (let sy = y0 >> 4; sy <= y1 >> 4; sy++) {
      const ya = Math.max(y0, sy << 4), yb = Math.min(y1, (sy << 4) + 15)
      for (let sz = z0 >> 4; sz <= z1 >> 4; sz++) {
        const za = Math.max(z0, sz << 4), zb = Math.min(z1, (sz << 4) + 15)
        for (let sx = x0 >> 4; sx <= x1 >> 4; sx++) {
          const m = this.meta[(sy * this.sz + sz) * this.sx + sx], k = m & 3
          if (over && m === 0) continue
          const xa = Math.max(x0, sx << 4), n = Math.min(x1, (sx << 4) + 15) - xa + 1
          const at = (m >>> 2) * 16, page = Math.floor(at / PAGE), o = at % PAGE, p = o >> 1
          const u8 = this.u8[page], u16 = this.u16[page]
          for (let y = ya; y <= yb; y++) {
            for (let z = za; z <= zb; z++) {
              const w = at0 + (y - y0) * strideY + (z - z0) * strideZ + (xa - x0)
              if (k === K_UNIFORM) { out.fill(m >>> 2, w, w + n); continue }
              const i = ((y & 15) << 8) | ((z & 15) << 4) | (xa & 15)
              if (over) {
                for (let j = 0; j < n; j++) {
                  const c = i + j
                  const v = k === K_16 ? u16[p + c] : k === K_8 ? u16[p + u8[o + 512 + c]] : u16[p + ((u8[o + 32 + (c >> 1)] >> ((c & 1) << 2)) & 15)]
                  if (v) out[w + j] = v
                }
              } else if (k === K_8) for (let j = 0, d = o + 512 + i; j < n; j++) out[w + j] = u16[p + u8[d + j]]
              else if (k === K_4) for (let j = 0, d = o + 32; j < n; j++) out[w + j] = u16[p + ((u8[d + ((i + j) >> 1)] >> (((i + j) & 1) << 2)) & 15)]
              else for (let j = 0; j < n; j++) out[w + j] = u16[p + i + j]
            }
          }
        }
      }
    }
  }

  /** Cambia todos los valores por map[valor]. */
  remap(map: Uint16Array): void {
    for (let s = 0; s < this.meta.length; s++) {
      const m = this.meta[s], k = m & 3
      if (k === K_UNIFORM) { this.meta[s] = (map[m >>> 2] << 2) >>> 0; continue }
      const at = (m >>> 2) * 16, page = Math.floor(at / PAGE), p = (at % PAGE) >> 1, u16 = this.u16[page]
      const n = k === K_4 ? 16 : k === K_8 ? 256 : SEC
      let same = true
      for (let j = 0; j < n; j++) { u16[p + j] = map[u16[p + j]]; if (u16[p + j] !== u16[p]) same = false }
      if (same) this.meta[s] = (u16[p] << 2) >>> 0
    }
  }

  /**
   * Recorre las secciones que pueden tener algún valor marcado en `flag`: las que no
   * lo tienen en su paleta local se saltan sin mirar sus celdas. `fn` recibe las
   * celdas de la sección y su esquina; devolver `false` para parar.
   */
  eachWith(flag: Uint8Array, fn: (cells: Uint16Array, x0: number, y0: number, z0: number, s: number) => boolean | void): void {
    const vals = new Uint16Array(256), tmp = new Uint16Array(SEC)
    for (let s = 0; s < this.meta.length; s++) {
      const n = this.sectionValues(s, vals)
      let any = n < 0
      for (let j = 0; j < n && !any; j++) if (flag[vals[j]]) any = true
      if (!any) continue
      this.section(s, tmp)
      const ix = s % this.sx, r = (s - ix) / this.sx, iz = r % this.sz
      if (fn(tmp, ix << 4, ((r - iz) / this.sz) << 4, iz << 4, s) === false) return
    }
  }

  /**
   * Primera y última capa (Y) con algo que no esté en `air` (por valor de paleta).
   * Si no hay nada, [height - 1, height - 1].
   */
  layerRange(air: Uint8Array): [number, number] {
    const { width: W, height: H, length: L } = this
    const vals = new Uint16Array(256), tmp = new Uint16Array(SEC)
    // Capas con algo de una fila de secciones, un bit por capa.
    const layers = (iy: number): number => {
      let bits = 0
      for (let iz = 0; iz < this.sz; iz++) for (let ix = 0; ix < this.sx; ix++) {
        const s = (iy * this.sz + iz) * this.sx + ix, n = this.sectionValues(s, vals)
        let any = n < 0
        for (let j = 0; j < n && !any; j++) if (!air[vals[j]]) any = true
        if (!any) continue
        this.section(s, tmp)
        const nx = Math.min(16, W - (ix << 4)), nz = Math.min(16, L - (iz << 4))
        for (let y = 0; y < 16; y++) {
          for (let z = 0; z < nz && !(bits & (1 << y)); z++) {
            for (let i = (y << 8) | (z << 4), e = i + nx; i < e; i++) if (!air[tmp[i]]) { bits |= 1 << y; break }
          }
        }
        if (bits === 0xffff) return bits
      }
      return iy === this.sy - 1 && H & 15 ? bits & ((1 << (H & 15)) - 1) : bits
    }
    let y0 = -1, y1 = -1
    for (let iy = 0; iy < this.sy && y0 < 0; iy++) {
      const b = layers(iy)
      if (b) y0 = (iy << 4) + (31 - Math.clz32(b & -b))
    }
    if (y0 < 0) return [H - 1, H - 1]
    for (let iy = this.sy - 1; y1 < 0; iy--) {
      const b = layers(iy)
      if (b) y1 = (iy << 4) + (31 - Math.clz32(b))
    }
    return [y0, y1]
  }

  /** Celdas por valor de paleta (`size` entradas). */
  counts(size: number): Float64Array {
    const out = new Float64Array(size)
    const tmp = new Uint16Array(SEC)
    for (let s = 0; s < this.meta.length; s++) {
      const ix = s % this.sx, r = (s - ix) / this.sx, iz = r % this.sz, iy = (r - iz) / this.sz
      const nx = Math.min(16, this.width - (ix << 4)), ny = Math.min(16, this.height - (iy << 4)), nz = Math.min(16, this.length - (iz << 4))
      const u = this.uniform(s)
      if (u >= 0) { out[u] += nx * ny * nz; continue }
      this.section(s, tmp)
      for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
        for (let i = (y << 8) | (z << 4), e = i + nx; i < e; i++) out[tmp[i]]++
      }
    }
    return out
  }

  // ── Escritura (GridBuilder y set) ──

  private static seen = new Uint32Array(65536)
  private static slot = new Uint16Array(65536)
  private static stamp = 0
  private static uniq = new Uint16Array(256)

  /** Guarda las 4096 celdas de una sección en lo mínimo que quepan. */
  store(s: number, cells: Uint16Array, count: number): void {
    const { seen, slot, uniq } = BlockGrid
    const st = ++BlockGrid.stamp
    let n = 0
    for (let i = 0; i < count && n <= 256; i++) {
      const v = cells[i]
      if (seen[v] === st) continue
      seen[v] = st
      if (n < 256) { uniq[n] = v; slot[v] = n }
      n++
    }
    if (n <= 1) { this.meta[s] = (cells[0] << 2) >>> 0; return }
    const k = n <= 16 ? K_4 : n <= 256 ? K_8 : K_16
    const o0 = this.alloc(SIZE[k])
    const page = Math.floor(o0 / PAGE), o = o0 % PAGE, p = o >> 1
    this.meta[s] = (((o0 / 16) << 2) | k) >>> 0
    const u8 = this.u8[page], u16 = this.u16[page]
    if (k === K_16) { u16.set(cells, p); return }
    const np = k === K_4 ? 16 : 256
    // Los huecos de la paleta local repiten la primera entrada: así sectionValues y
    // remap no ven valores que la sección no tiene.
    for (let j = 0; j < np; j++) u16[p + j] = uniq[j < n ? j : 0]
    if (k === K_8) for (let i = 0, d = o + 512; i < SEC; i++) u8[d + i] = slot[cells[i]]
    else for (let i = 0, d = o + 32; i < SEC; i += 2, d++) u8[d] = slot[cells[i]] | (slot[cells[i + 1]] << 4)
  }

  private alloc(size: number): number {
    // Una sección no cruza de una página a otra.
    if (!this.pages.length || (this.used % PAGE) + size > PAGE || this.used === this.pages.length * PAGE) {
      this.used = this.pages.length * PAGE
      this.addPage(new ArrayBuffer(PAGE))
    }
    const at = this.used
    this.used += size
    return at
  }

  private addPage(p: ArrayBuffer): void {
    this.pages.push(p); this.u8.push(new Uint8Array(p)); this.u16.push(new Uint16Array(p))
  }

  /** Recorta la última página a lo que se usa (en un schematic pequeño es casi toda). */
  trim(): void {
    const n = this.pages.length
    if (!n) return
    const end = this.used - (n - 1) * PAGE
    if (end >= PAGE) return
    const p = this.pages[n - 1].slice(0, end)
    this.pages[n - 1] = p; this.u8[n - 1] = new Uint8Array(p); this.u16[n - 1] = new Uint16Array(p)
    // Si set() necesita más sitio, irá en una página nueva.
    this.used = n * PAGE
  }
}

/**
 * Construye un BlockGrid en el orden en que vienen los archivos (y, z, x): solo
 * tiene en plano las 16 capas en curso (`slab`), no el volumen entero.
 */
export class GridBuilder {
  readonly grid: BlockGrid
  /** Las 16 capas en curso, en orden canónico. */
  readonly slab: Uint16Array
  private readonly tmp = new Uint16Array(SEC)
  private pos = 0
  private slabAt = 0
  private touched = false

  constructor(width: number, height: number, length: number) {
    this.grid = new BlockGrid(width, height, length)
    this.slab = new Uint16Array(width * length * Math.min(16, height))
  }

  get full(): boolean { return this.slabAt * 16 >= this.grid.height }

  /** Celda siguiente. */
  push(v: number): void {
    if (v) { this.slab[this.pos] = v; this.touched = true }
    if (++this.pos === this.slab.length) this.next()
  }

  /** Salta `n` celdas a 0. */
  skip(n: number): void {
    while (n > 0 && !this.full) {
      const k = Math.min(n, this.slab.length - this.pos)
      this.pos += k; n -= k
      if (this.pos === this.slab.length) this.next()
    }
  }

  private next(): void {
    if (this.touched) this.flushSlab(this.slabAt)
    this.slabAt++
    this.pos = 0
    this.touched = false
  }

  /** Guarda las 16 capas de `slab` como la fila de secciones `sy` y las deja a 0. */
  flushSlab(sy: number): void {
    const { width: W, length: L, height: H, sx, sz } = this.grid
    const { slab, tmp, grid } = this
    const ny = Math.min(16, H - (sy << 4))
    if (ny <= 0) return
    for (let iz = 0; iz < sz; iz++) {
      const nz = Math.min(16, L - (iz << 4))
      for (let ix = 0; ix < sx; ix++) {
        const nx = Math.min(16, W - (ix << 4))
        const first = slab[(iz << 4) * W + (ix << 4)]
        // Las celdas de fuera del volumen (borde) repiten la primera, para que no
        // cuenten como otra cosa.
        if (nx < 16 || ny < 16 || nz < 16) tmp.fill(first)
        let same = true
        for (let y = 0; y < ny; y++) {
          for (let z = 0; z < nz; z++) {
            let r = (y * L + (iz << 4) + z) * W + (ix << 4), i = (y << 8) | (z << 4)
            for (const e = i + nx; i < e; i++, r++) { const v = slab[r]; tmp[i] = v; if (v !== first) same = false }
          }
        }
        const s = (sy * sz + iz) * sx + ix
        if (same) grid.meta[s] = (first << 2) >>> 0
        else grid.store(s, tmp, SEC)
      }
    }
    slab.fill(0)
  }

  /** Cierra lo que quede (las celdas que falten se quedan a 0). */
  finish(): BlockGrid {
    if (this.touched && !this.full) this.flushSlab(this.slabAt)
    this.grid.trim()
    return this.grid
  }
}
