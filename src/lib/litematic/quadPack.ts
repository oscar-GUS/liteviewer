// Malla de las builds gigantes: la misma, quad a quad, en ~9 bytes por quad en vez de 64.
//
// En una build casi todos los quads repiten forma, textura y sombra: la Valkyria tiene
// 29,7 millones, pero en un trozo hay como mucho unos 6.000 distintos si se mira cada
// uno desde su bloque, y unos 2.000 juegos de color. Así que cada trozo lleva sus tablas
// (formas, colores y, en exhibición, luz) y cada quad solo dice en qué bloque está y qué
// entradas usa. El vertex shader lo deshace (chunkDraw.ts): salen los mismos números que
// había en PackedBuffers, sin redondear nada.
//
// Los quads van además agrupados por hacia dónde miran, en cada grupo por sección de
// 16x16x16, y dentro de eso por capa en Y. Las secciones que quedan detrás de otras
// (occlusion.ts) no se ven, y con caras de un solo lado (FrontSide) los grupos que dan la
// espalda a la cámara tampoco: ChunkDraw no los dibuja.

import { PackedBuffers, PACK_STEPS } from './buildMesh'

/** Lado de una sección, en bloques. */
export const SEC_BITS = 4, SECTION = 1 << SEC_BITS
/** Las cajas de las secciones van en pasos de 1/BOX_STEPS de bloque. */
export const BOX_STEPS = 8
/** En `places`, los bits donde empiezan la Z y la Y (la X, en los de abajo). */
export const SEC_Z = 4, SEC_Y = 8
/** Texels de cabecera de cada malla. */
export const HEAD = 3

/**
 * Texels de 2 x 32 bits, seguidos: los colores (2 cada uno, del último al primero), la
 * cabecera, las formas (6 cada una), los quads y, con luz, la entrada de luz de cada quad
 * (2 por texel) y las luces (2). Todo se cuenta desde la cabecera: así las dos tablas que
 * usa cada vértice están en un sitio fijo y no hay que leer dónde empiezan.
 */
export interface QuadBuffers {
  quadPack: true
  quads: number
  origin: [number, number, number]
  data: Uint32Array
  /** Texel de la cabecera, y del primer quad contando desde ella. */
  head: number
  first: number
  /** Capas de la malla. */
  height: number
  /**
   * Celdas: los quads de un grupo en una sección. El primer quad de cada una, en el orden
   * en que están; al final, una de más con donde acaba la última.
   */
  heads: Uint32Array
  /** De qué sección es cada celda. */
  cellSec: Uint16Array
  /** El quad donde empieza cada una de las 16 capas de cada celda. */
  layers: Uint32Array
  /** Primera celda de cada grupo (y al final, cuántas hay). */
  groupsAt: number[]
  /** Quads de cada sección. */
  secQuads: Uint32Array
  /** Caja de lo que hay en cada sección, desde `origin`: [x0, y0, z0, x1, y1, z1]. */
  boxes: Uint16Array
  /** Dónde cae cada sección en la malla, en secciones (SEC_*). */
  places: Uint16Array
}

/** Grupos por dirección: los que no miran a un eje, +Y, +X, +Z, -X, -Z, -Y. Los que se ven
 *  a la vez suelen quedar seguidos y salen en un dibujo. */
export const QUAD_GROUPS = 7
export const GROUP_AXIS = [-1, 1, 0, 2, 0, 2, 1]
export const GROUP_SIGN = [0, 1, 1, 1, -1, -1, -1]
const GROUP_OF = [[2, 4], [1, 6], [3, 5]]   // [eje][0 = hacia +, 1 = hacia -]

// Entradas distintas de `w` palabras, numeradas según aparecen.
class Dict {
  n = 0
  words: Uint32Array
  private slots = new Int32Array(1 << 12)
  constructor(private readonly w: number) { this.words = new Uint32Array(w << 10) }

  reset(): void { this.n = 0; this.slots.fill(0) }

  add(k: Uint32Array): number {
    const w = this.w
    const h = this.hash(k, 0)
    let mask = this.slots.length - 1, s = h & mask
    for (let e = this.slots[s]; e; e = this.slots[s = (s + 1) & mask]) {
      const o = (e - 1) * w
      let i = 0
      while (i < w && this.words[o + i] === k[i]) i++
      if (i === w) return e - 1
    }
    if ((this.n + 1) * 2 > this.slots.length) {
      this.slots = new Int32Array(this.slots.length * 2)
      mask = this.slots.length - 1
      for (let e = 0; e < this.n; e++) {
        let q = this.hash(this.words, e * w) & mask
        while (this.slots[q]) q = (q + 1) & mask
        this.slots[q] = e + 1
      }
      s = h & mask
      while (this.slots[s]) s = (s + 1) & mask
    }
    if ((this.n + 1) * w > this.words.length) { const a = new Uint32Array(this.words.length * 2); a.set(this.words); this.words = a }
    this.words.set(k, this.n * w)
    this.slots[s] = ++this.n
    return this.n - 1
  }

  private hash(a: Uint32Array, o: number): number {
    let h = 0x9e3779b9
    for (let i = 0; i < this.w; i++) { h = Math.imul(h ^ a[o + i], 0x85ebca6b); h ^= h >>> 13 }
    return (h ^ (h >>> 16)) >>> 0
  }
}

// Hacia dónde mira el quad que empieza en p[w], si es plano y perpendicular a un eje.
function groupOf(p: Uint16Array, w: number): number {
  for (let a = 0; a < 3; a++) {
    const c = p[w + a]
    if (p[w + 6 + a] !== c || p[w + 12 + a] !== c || p[w + 18 + a] !== c) continue
    const u = w + (a + 1) % 3, v = w + (a + 2) % 3
    const ux = p[u + 12] - p[u], vx = p[v + 12] - p[v]
    const s = (p[u + 6] - p[u]) * vx - (p[v + 6] - p[v]) * ux   // triángulo 0,1,2
    const t = ux * (p[v + 18] - p[v]) - vx * (p[u + 18] - p[u])  // triángulo 0,2,3
    if (s >= 0 && t >= 0 && s + t > 0) return GROUP_OF[a][0]
    if (s <= 0 && t <= 0 && s + t < 0) return GROUP_OF[a][1]
    return 0
  }
  return 0
}

export class QuadPacker {
  private readonly shapes = new Dict(12)
  private readonly colors = new Dict(4)
  private readonly lights = new Dict(4)
  private key = new Uint32Array(0)
  private readonly k12 = new Uint32Array(12)
  private readonly k4 = new Uint32Array(4)

  /** layers: quad donde empieza cada una de las h capas de `g` (h + 1 entradas). */
  pack(g: PackedBuffers, layers: Uint32Array): QuadBuffers {
    const n = g.quads, h = layers.length - 1, p = g.geo
    const p32 = new Uint32Array(p.buffer, p.byteOffset, n * 12)
    const col = new Uint32Array(g.col.buffer, g.col.byteOffset, n * 4)
    const lit = g.lit ? new Uint32Array(g.lit.buffer, g.lit.byteOffset, n * 4) : null
    // Secciones: 8 x 8 en planta (un trozo son 4 x 4, y lo que asoma por el borde) por franja.
    const nb = Math.ceil(h / SECTION), pb = 7 - SEC_BITS, ns = nb << (2 * pb)
    if (this.key.length < n) this.key = new Uint32Array(n)
    const key = this.key
    const count = new Uint32Array(QUAD_GROUPS * ns * SECTION)
    const sbox = new Uint16Array(ns * 6), used = new Uint8Array(ns)
    const unit = PACK_STEPS / BOX_STEPS
    for (let y = 0; y < h; y++) for (let q = layers[y], w = q * 24; q < layers[y + 1]; q++, w += 24) {
      const x0 = Math.min(p[w], p[w + 6], p[w + 12], p[w + 18]), x1 = Math.max(p[w], p[w + 6], p[w + 12], p[w + 18])
      const y0 = Math.min(p[w + 1], p[w + 7], p[w + 13], p[w + 19]), y1 = Math.max(p[w + 1], p[w + 7], p[w + 13], p[w + 19])
      const z0 = Math.min(p[w + 2], p[w + 8], p[w + 14], p[w + 20]), z1 = Math.max(p[w + 2], p[w + 8], p[w + 14], p[w + 20])
      const s = ((((y >> SEC_BITS) << pb) | (Math.floor(z0 / PACK_STEPS) >> SEC_BITS)) << pb) | (Math.floor(x0 / PACK_STEPS) >> SEC_BITS), b = s * 6
      const X0 = Math.floor(x0 / unit), Y0 = Math.floor(y0 / unit), Z0 = Math.floor(z0 / unit)
      const X1 = Math.ceil(x1 / unit), Y1 = Math.ceil(y1 / unit), Z1 = Math.ceil(z1 / unit)
      if (!used[s]) { used[s] = 1; sbox[b] = X0; sbox[b + 1] = Y0; sbox[b + 2] = Z0; sbox[b + 3] = X1; sbox[b + 4] = Y1; sbox[b + 5] = Z1 }
      else {
        if (X0 < sbox[b]) sbox[b] = X0
        if (Y0 < sbox[b + 1]) sbox[b + 1] = Y0
        if (Z0 < sbox[b + 2]) sbox[b + 2] = Z0
        if (X1 > sbox[b + 3]) sbox[b + 3] = X1
        if (Y1 > sbox[b + 4]) sbox[b + 4] = Y1
        if (Z1 > sbox[b + 5]) sbox[b + 5] = Z1
      }
      const gr = groupOf(p, w)
      count[key[q] = (gr * ns + s) * SECTION + (y & (SECTION - 1))]++
    }
    // Las secciones que tienen algo, numeradas.
    const boxes: number[] = [], places: number[] = [], num = new Uint16Array(ns)
    for (let s = 0; s < ns; s++) {
      if (!used[s]) continue
      num[s] = places.length
      places.push(((s >> (2 * pb)) << SEC_Y) | (((s >> pb) & ((1 << pb) - 1)) << SEC_Z) | (s & ((1 << pb) - 1)))
      for (let k = 0; k < 6; k++) boxes.push(sbox[s * 6 + k])
    }
    // Dónde empieza cada capa de cada celda, y las celdas que tienen algo.
    const heads: number[] = [], cellSec: number[] = [], rows: number[] = [], groupsAt: number[] = [], secQuads = new Uint32Array(places.length)
    let at = 0
    for (let j = 0; j < QUAD_GROUPS * ns; j++) {
      if (j % ns === 0) groupsAt.push(heads.length)
      const from = at, i = j * SECTION
      for (let y = 0; y < SECTION; y++) { const k = count[i + y]; count[i + y] = at; at += k }
      if (at === from) continue
      heads.push(from)
      cellSec.push(num[j % ns])
      secQuads[num[j % ns]] += at - from
      for (let y = 0; y < SECTION; y++) rows.push(count[i + y])
    }
    groupsAt.push(heads.length)
    heads.push(at)

    const { shapes, colors, lights, k12, k4 } = this
    shapes.reset(); colors.reset(); lights.reset()
    const rec = new Uint32Array(n * 2), li = lit ? new Uint32Array(n + (n & 1)) : null
    for (let q = 0; q < n; q++) {
      const w = q * 24, d = q * 12
      const bx = Math.floor(Math.min(p[w], p[w + 6], p[w + 12], p[w + 18]) / PACK_STEPS)
      const by = Math.floor(Math.min(p[w + 1], p[w + 7], p[w + 13], p[w + 19]) / PACK_STEPS)
      const bz = Math.floor(Math.min(p[w + 2], p[w + 8], p[w + 14], p[w + 20]) / PACK_STEPS)
      const xy = bx * PACK_STEPS + by * PACK_STEPS * 65536, z = bz * PACK_STEPS
      for (let c = 0; c < 4; c++) {
        k12[c * 2] = p32[d + c * 3] - xy
        k12[c * 2 + 1] = p32[d + c * 3 + 1] - z
        k12[8 + c] = p32[d + c * 3 + 2]
      }
      const s = shapes.add(k12)
      for (let c = 0; c < 4; c++) k4[c] = col[q * 4 + c]
      const k = colors.add(k4)
      const o = count[key[q]]++
      // 7 bits por eje para el bloque; la forma ocupa 5 más aquí y 16 en la otra palabra,
      // y el color 6 y 16: caben más entradas que quads tiene un trozo.
      rec[o * 2] = (bx | (by << 7) | (bz << 14) | ((s >>> 16) << 21) | ((k >>> 16) << 26)) >>> 0
      rec[o * 2 + 1] = ((s & 0xffff) | (k << 16)) >>> 0
      if (li) {
        for (let c = 0; c < 4; c++) k4[c] = lit![q * 4 + c]
        li[o] = lights.add(k4)
      }
    }
    const a0 = colors.n * 2, a1 = a0 + HEAD, a2 = a1 + shapes.n * 6, a3 = a2 + n, a4 = a3 + (li ? li.length / 2 : 0)
    const data = new Uint32Array((a4 + lights.n * 2) * 2)
    // El origen es la esquina de una celda y el centro de la build cae en medios bloques:
    // en mitades es entero, y con 32768 de más, positivo.
    const o2 = g.origin.map((v) => Math.round(v * 2) + 32768)
    data.set([(o2[0] | (o2[1] << 16)) >>> 0, o2[2], a2 - a0, li ? a3 - a0 : 0, a4 - a0], a0 * 2)
    for (let k = 0; k < colors.n; k++) for (let c = 0; c < 4; c++) data[(a0 - (k + 1) * 2) * 2 + c] = colors.words[k * 4 + c]
    data.set(shapes.words.subarray(0, shapes.n * 12), a1 * 2)
    data.set(rec, a2 * 2)
    if (li) { data.set(li, a3 * 2); data.set(lights.words.subarray(0, lights.n * 4), a4 * 2) }
    return {
      quadPack: true, quads: n, origin: g.origin, data, head: a0, first: a2 - a0, height: h,
      heads: new Uint32Array(heads), cellSec: new Uint16Array(cellSec), layers: new Uint32Array(rows), groupsAt, secQuads, boxes: new Uint16Array(boxes), places: new Uint16Array(places),
    }
  }
}
