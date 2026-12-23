// Versiones simplificadas de un trozo de malla, para lo que se ve de lejos en las
// builds gigantes (Space Valkyria son 29,7 M de quads: 1,9 GB en la GPU y 59 M de
// triángulos por frame).
//
// Salen de la malla exacta del trozo y no de sus bloques: los quads que caen en la
// misma celda gruesa (2, 4 u 8 bloques de lado) y miran al mismo lado se juntan en
// uno con su área, su color medio (textura incluida), su luz y su sitio. Así una valla
// sigue siendo una valla fina, y una pared, una pared entera. No llevan textura: sus
// UV apuntan a la casilla blanca del atlas, y valen los materiales de siempre.

import { PACK_STEPS, PACK_MARGIN, PackedBuffers } from './buildMesh'

/** Píxeles de un atlas (RGBA), para el color medio de cada textura. */
export interface AtlasPixels { w: number; h: number; data: Uint8Array | Uint8ClampedArray }

/** Niveles: el nivel L junta 2^L bloques. El 0 es la malla exacta. */
export const LOD_LEVELS = 3

// Una celda gruesa con menos de esta parte de su cara cubierta no se dibuja.
const MIN_COVER = 1 / 48

// Color medio de un trozo de atlas: r, g, b de los téxeles que se ven, qué parte se ve
// (los que pasan el alphaTest) y el alfa medio de todos.
class TexMeans {
  private memo = new Map<number, Float32Array>()
  private lastKey = -1
  private last: Float32Array = GREY

  constructor(private readonly px: AtlasPixels | null) {}

  // Rectángulo en las UV de la malla compacta (0-65535).
  get(u0: number, v0: number, u1: number, v1: number): Float32Array {
    const p = this.px
    if (!p) return GREY
    const x0 = Math.min(p.w - 1, Math.floor((u0 / 65535) * p.w + 0.05)), y0 = Math.min(p.h - 1, Math.floor((v0 / 65535) * p.h + 0.05))
    const nx = Math.max(1, Math.min(p.w - x0, Math.ceil((u1 / 65535) * p.w - 0.05) - x0)), ny = Math.max(1, Math.min(p.h - y0, Math.ceil((v1 / 65535) * p.h - 0.05) - y0))
    const key = ((x0 * 8192 + y0) * 1024 + Math.min(1023, nx)) * 1024 + Math.min(1023, ny)
    if (key === this.lastKey) return this.last
    let m = this.memo.get(key)
    if (!m) {
      let r = 0, g = 0, b = 0, n = 0, al = 0
      for (let y = y0; y < y0 + ny; y++) for (let x = x0; x < x0 + nx; x++) {
        const o = (y * p.w + x) * 4, a = p.data[o + 3]
        al += a
        if (a < 128) continue
        r += p.data[o]; g += p.data[o + 1]; b += p.data[o + 2]; n++
      }
      m = new Float32Array(5)
      if (n) { m[0] = r / n / 255; m[1] = g / n / 255; m[2] = b / n / 255 }
      m[3] = n / (nx * ny)
      m[4] = al / (nx * ny * 255)
      this.memo.set(key, m)
    }
    this.lastKey = key
    this.last = m
    return m
  }
}
const GREY: Float32Array = Float32Array.from([0.55, 0.55, 0.55, 1, 1])

// Lo que se va juntando de cada celda gruesa y lado (6 por celda), 16 números seguidos:
// caben en una línea de caché, que aquí es casi todo el tiempo.
const AREA = 0, RGB = 1, ALPHA = 4   // color y alfa, por área
const PLANE = 5                      // lo más hacia fuera
const RECT = 6                       // b0, c0, b1, c1 (los dos ejes de la cara)
const LIT = 10                       // 3, por área
const PAL = 14                       // y en el 13, el área del quad que la puso
const KIND = 15                      // cuarto byte de la luz (RawBuffers.lit), sin el vaivén

class Cells {
  readonly v: Float32Array
  readonly touched: Int32Array
  count = 0

  constructor(readonly side: number, readonly ny: number) {
    const n = side * side * ny * 6
    this.v = new Float32Array(n * 16)
    this.touched = new Int32Array(n)
  }

  add(i: number, a: number, r: number, g: number, b: number, al: number, plane: number,
    b0: number, c0: number, b1: number, c1: number, l0: number, l1: number, l2: number, kind: number, pal: number): void {
    const v = this.v, o = i * 16
    if (v[o] === 0) {
      this.touched[this.count++] = i
      v[o] = a; v[o + 1] = r * a; v[o + 2] = g * a; v[o + 3] = b * a; v[o + 4] = al * a
      v[o + 5] = plane; v[o + 6] = b0; v[o + 7] = c0; v[o + 8] = b1; v[o + 9] = c1
      v[o + 10] = l0 * a; v[o + 11] = l1 * a; v[o + 12] = l2 * a; v[o + 13] = a; v[o + 14] = pal; v[o + 15] = kind
      return
    }
    if (i & 1 ? plane < v[o + 5] : plane > v[o + 5]) v[o + 5] = plane   // 6 lados por celda: el bit 0 es el sentido
    if (b0 < v[o + 6]) v[o + 6] = b0
    if (c0 < v[o + 7]) v[o + 7] = c0
    if (b1 > v[o + 8]) v[o + 8] = b1
    if (c1 > v[o + 9]) v[o + 9] = c1
    v[o] += a; v[o + 1] += r * a; v[o + 2] += g * a; v[o + 3] += b * a; v[o + 4] += al * a
    v[o + 10] += l0 * a; v[o + 11] += l1 * a; v[o + 12] += l2 * a
    if (a > v[o + 13]) { v[o + 13] = a; v[o + 14] = pal; v[o + 15] = kind }
  }

  // Lo que cubre de verdad: sus caras paralelas se tapan unas a otras.
  cover(i: number): number {
    const v = this.v, o = i * 16
    return Math.min(v[o], (v[o + 8] - v[o + 6]) * (v[o + 9] - v[o + 7]))
  }

  clear(): void {
    for (let k = 0; k < this.count; k++) this.v[this.touched[k] * 16] = 0
    this.count = 0
  }
}

/** Una versión simplificada: sus mallas (MESH_KINDS) y dónde empieza cada capa gruesa. */
export interface LodMesh { geo: (PackedBuffers | null)[]; layers: Uint32Array }

export class LodBuilder {
  private readonly block: TexMeans
  private readonly entity: TexMeans
  private cells: Cells[] = []

  /** white: centro de la casilla blanca del atlas de bloques, en UV (0 a 1). */
  constructor(block: AtlasPixels | null, entity: AtlasPixels | null, private readonly white: [number, number]) {
    this.block = new TexMeans(block)
    this.entity = new TexMeans(entity)
  }

  /**
   * Las versiones 1 a LOD_LEVELS de un trozo de `side` x `ny` x `side` celdas. `off`:
   * dónde empieza lo mallado dentro del trozo (con un corte en X o Z no es su esquina).
   */
  build(geo: (PackedBuffers | null)[], side: number, ny: number, off: [number, number, number]): LodMesh[] {
    if (this.cells[0]?.side !== side >> 1 || this.cells[0]?.ny !== ny >> 1) {
      this.cells = Array.from({ length: LOD_LEVELS }, (_, l) => new Cells(side >> (l + 1), Math.max(1, ny >> (l + 1))))
    }
    const out: LodMesh[] = this.cells.map((c) => ({ geo: [null, null, null, null], layers: new Uint32Array(4 * (c.ny + 1)) }))
    // Los de entidades (cofres, cabezas) van con los opacos: sin textura da igual el atlas.
    // Los que dan luz también, salvo en la malla con luz: solo ahí llevan otro material.
    const lit = geo.some((g) => g?.lit)
    for (const [to, from] of (lit ? [[0, [0, 2]], [1, [1]], [3, [3]]] : [[0, [0, 2, 3]], [1, [1]]]) as [number, number[]][]) {
      const src = from.map((k) => geo[k]).filter((g): g is PackedBuffers => !!g)
      if (!src.length) continue
      for (const k of from) if (geo[k]) this.collect(geo[k]!, k === 2 ? this.entity : this.block, k === 1, off)
      const hasLit = !!src[0].lit
      for (let l = 0; l < LOD_LEVELS; l++) {
        if (l > 0) this.fold(this.cells[l - 1], this.cells[l])
        out[l].geo[to] = this.emit(this.cells[l], 2 << l, src[0].origin, off, hasLit, out[l].layers, to)
      }
      for (const c of this.cells) c.clear()
    }
    return out
  }

  // Los quads de la malla exacta, a las celdas de 2 bloques.
  private collect(g: PackedBuffers, tex: TexMeans, trans: boolean, off: [number, number, number]): void {
    const c = this.cells[0], p = g.geo, col = g.col, lit = g.lit
    const S = 1 / PACK_STEPS, W = c.side, H = c.ny
    const ox = off[0] - PACK_MARGIN, oy = off[1] - PACK_MARGIN, oz = off[2] - PACK_MARGIN
    for (let q = 0; q < g.quads; q++) {
      const w = q * 24
      const ax = p[w], ay = p[w + 1], az = p[w + 2], bx = p[w + 6], by = p[w + 7], bz = p[w + 8]
      const cx = p[w + 12], cy = p[w + 13], cz = p[w + 14], dx = p[w + 18], dy = p[w + 19], dz = p[w + 20]
      const ex = cx - ax, ey = cy - ay, ez = cz - az, fx = dx - bx, fy = dy - by, fz = dz - bz
      const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx
      const mx = Math.abs(nx), my = Math.abs(ny), mz = Math.abs(nz)
      const area = Math.sqrt(nx * nx + ny * ny + nz * nz) * 0.5 * S * S
      if (area < 1e-6) continue
      const axis = my >= mx && my >= mz ? 1 : mx >= mz ? 0 : 2
      const neg = (axis === 0 ? nx : axis === 1 ? ny : nz) < 0 ? 1 : 0
      const u0 = p[w + 4], v0 = p[w + 5], u1 = p[w + 10], v1 = p[w + 11], u2 = p[w + 16], v2 = p[w + 17], u3 = p[w + 22], v3 = p[w + 23]
      const m = tex.get(Math.min(u0, u1, u2, u3), Math.min(v0, v1, v2, v3), Math.max(u0, u1, u2, u3), Math.max(v0, v1, v2, v3))
      const cov = trans ? 1 : m[3]
      if (cov <= 0) continue
      const x0 = Math.min(ax, bx, cx, dx) * S + ox, x1 = Math.max(ax, bx, cx, dx) * S + ox
      const y0 = Math.min(ay, by, cy, dy) * S + oy, y1 = Math.max(ay, by, cy, dy) * S + oy
      const z0 = Math.min(az, bz, cz, dz) * S + oz, z1 = Math.max(az, bz, cz, dz) * S + oz
      // La celda del bloque que tiene la cara, no la de delante.
      const e = neg ? 0.01 : -0.01
      let gx = (((x0 + x1) / 2 + (axis === 0 ? e : 0)) * 0.5) | 0, gy = (((y0 + y1) / 2 + (axis === 1 ? e : 0)) * 0.5) | 0, gz = (((z0 + z1) / 2 + (axis === 2 ? e : 0)) * 0.5) | 0
      gx = gx < 0 ? 0 : gx >= W ? W - 1 : gx; gy = gy < 0 ? 0 : gy >= H ? H - 1 : gy; gz = gz < 0 ? 0 : gz >= W ? W - 1 : gz
      const k = q * 16
      const r = (col[k] + col[k + 4] + col[k + 8] + col[k + 12]) / 1020, gg = (col[k + 1] + col[k + 5] + col[k + 9] + col[k + 13]) / 1020, b = (col[k + 2] + col[k + 6] + col[k + 10] + col[k + 14]) / 1020
      // Los dos ejes de la cara, siempre en el mismo orden: el siguiente y el otro.
      c.add(((gy * W + gz) * W + gx) * 6 + axis * 2 + neg, area * cov, r * m[0], gg * m[1], b * m[2], trans ? m[4] : 1,
        axis === 0 ? (neg ? x0 : x1) : axis === 1 ? (neg ? y0 : y1) : neg ? z0 : z1,
        axis === 0 ? y0 : axis === 1 ? z0 : x0, axis === 0 ? z0 : axis === 1 ? x0 : y0,
        axis === 0 ? y1 : axis === 1 ? z1 : x1, axis === 0 ? z1 : axis === 1 ? x1 : y1,
        lit ? (lit[k] + lit[k + 4] + lit[k + 8] + lit[k + 12]) / 4 : 0, lit ? (lit[k + 1] + lit[k + 5] + lit[k + 9] + lit[k + 13]) / 4 : 0,
        lit ? (lit[k + 2] + lit[k + 6] + lit[k + 10] + lit[k + 14]) / 4 : 0, lit ? lit[k + 3] & 7 : 0, p[w + 3])
    }
  }

  // Las celdas de un nivel, a las del siguiente (el doble de grandes).
  private fold(a: Cells, b: Cells): void {
    const W = a.side, v = a.v
    for (let k = 0; k < a.count; k++) {
      const i = a.touched[k], d = i % 6, o = i * 16
      let r = (i - d) / 6
      const x = r % W; r = (r - x) / W
      const z = r % W, y = (r - z) / W
      const s = 1 / v[o + AREA]
      b.add(((Math.min(b.ny - 1, y >> 1) * b.side + (z >> 1)) * b.side + (x >> 1)) * 6 + d, a.cover(i),
        v[o + RGB] * s, v[o + RGB + 1] * s, v[o + RGB + 2] * s, v[o + ALPHA] * s, v[o + PLANE],
        v[o + RECT], v[o + RECT + 1], v[o + RECT + 2], v[o + RECT + 3], v[o + LIT] * s, v[o + LIT + 1] * s, v[o + LIT + 2] * s, v[o + KIND], v[o + PAL])
    }
  }

  private emit(c: Cells, size: number, origin: [number, number, number], off: [number, number, number], hasLit: boolean, layers: Uint32Array, kind: number): PackedBuffers | null {
    const min = size * size * MIN_COVER, per = c.side * c.side * 6
    const ids = c.touched.subarray(0, c.count).filter((i) => c.cover(i) >= min).sort()
    const n = ids.length, base = kind * (c.ny + 1)
    for (let y = 0, k = 0; y <= c.ny; y++) {
      while (k < n && ids[k] < y * per) k++
      layers[base + y] = k
    }
    if (!n) return null
    const geo = new Uint16Array(n * 24), col = new Uint8Array(n * 16), lit = hasLit ? new Uint8Array(n * 16) : undefined
    const wu = Math.round(this.white[0] * 65535), wv = Math.round(this.white[1] * 65535)
    const cv = c.v, v = [0, 0, 0], o = [off[0] - PACK_MARGIN, off[1] - PACK_MARGIN, off[2] - PACK_MARGIN]
    for (let k = 0; k < n; k++) {
      const i = ids[k], d = i % 6, axis = d >> 1, neg = d & 1, i0 = i * 16, s = 1 / cv[i0]
      const sb = (axis + 1) % 3, sc = (axis + 2) % 3
      const w = cv[i0 + RECT + 2] - cv[i0 + RECT], h = cv[i0 + RECT + 3] - cv[i0 + RECT + 1]
      // Lo que no llena su rectángulo encoge hasta su área, sin moverse del centro.
      const f = Math.sqrt(c.cover(i) / Math.max(1e-6, w * h)), e = f > 0.95 ? 1 : f
      const mb = (cv[i0 + RECT] + cv[i0 + RECT + 2]) / 2, mc = (cv[i0 + RECT + 1] + cv[i0 + RECT + 3]) / 2
      const r = Math.min(255, cv[i0 + RGB] * s * 255 + 0.5), g = Math.min(255, cv[i0 + RGB + 1] * s * 255 + 0.5), b = Math.min(255, cv[i0 + RGB + 2] * s * 255 + 0.5), al = Math.min(255, cv[i0 + ALPHA] * s * 255 + 0.5)
      for (let j = 0; j < 4; j++) {
        // Vista desde fuera, en el sentido contrario a las agujas.
        const jj = neg ? 3 - j : j
        v[axis] = cv[i0 + PLANE]
        v[sb] = mb + (jj === 1 || jj === 2 ? 0.5 : -0.5) * w * e
        v[sc] = mc + (jj >= 2 ? 0.5 : -0.5) * h * e
        const a = k * 24 + j * 6, z = k * 16 + j * 4
        for (let x = 0; x < 3; x++) geo[a + x] = Math.max(0, Math.min(65535, (v[x] - o[x]) * PACK_STEPS + 0.5))
        geo[a + 3] = cv[i0 + PAL]; geo[a + 4] = wu; geo[a + 5] = wv
        col[z] = r; col[z + 1] = g; col[z + 2] = b; col[z + 3] = al
        if (lit) { lit[z] = cv[i0 + LIT] * s + 0.5; lit[z + 1] = cv[i0 + LIT + 1] * s + 0.5; lit[z + 2] = cv[i0 + LIT + 2] * s + 0.5; lit[z + 3] = cv[i0 + KIND] }
      }
    }
    return { packed: true, quads: n, origin, geo, col, lit }
  }
}
