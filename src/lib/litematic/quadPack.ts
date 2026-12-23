// Malla de las builds gigantes: la misma, quad a quad, en ~9 bytes por quad en vez de 64.
//
// En una build casi todos los quads repiten forma, textura y sombra: la Valkyria tiene
// 29,7 millones, pero en un trozo hay como mucho unos 6.000 distintos si se mira cada
// uno desde su bloque, y unos 2.000 juegos de color. Así que cada trozo lleva sus tablas
// (formas, colores y, en exhibición, luz) y cada quad solo dice en qué bloque está y qué
// entradas usa. El vertex shader lo deshace (chunkDraw.ts): salen los mismos números que
// había en PackedBuffers, sin redondear nada.
//
// Los quads van además agrupados por hacia dónde miran, y dentro de cada grupo por capa
// en Y. Con caras de un solo lado (FrontSide), los grupos que dan la espalda a la cámara
// no se ven nunca y ChunkDraw no los dibuja: la mitad de los vértices.

import { PackedBuffers, PACK_STEPS } from './buildMesh'

/**
 * Texels de 2 x 32 bits, seguidos: `quads` quads, las formas (6 cada una), los colores
 * (2 cada uno) y, con luz, la entrada de luz de cada quad (2 por texel) y las luces (2).
 */
export interface QuadBuffers {
  quadPack: true
  quads: number
  origin: [number, number, number]
  data: Uint32Array
  /** Texel donde empiezan formas, colores y luz (0 = sin luz). */
  at: [number, number, number]
  /**
   * Quad donde empieza cada capa de cada grupo: starts[g * (h + 1) + capa], y la entrada
   * h es donde acaba el grupo.
   */
  starts: Uint32Array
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
  private group = new Uint8Array(0)
  private readonly k12 = new Uint32Array(12)
  private readonly k4 = new Uint32Array(4)

  /**
   * layers: quad donde empieza cada una de las h capas de `g` (h + 1 entradas).
   * sort: agrupar por dirección. Lo translúcido no: se mezcla en el orden en que va.
   */
  pack(g: PackedBuffers, layers: Uint32Array, sort: boolean): QuadBuffers {
    const n = g.quads, h = layers.length - 1, p = g.geo
    const p32 = new Uint32Array(p.buffer, p.byteOffset, n * 12)
    const col = new Uint32Array(g.col.buffer, g.col.byteOffset, n * 4)
    const lit = g.lit ? new Uint32Array(g.lit.buffer, g.lit.byteOffset, n * 4) : null
    if (this.group.length < n) this.group = new Uint8Array(n)
    const grp = this.group
    const starts = new Uint32Array(QUAD_GROUPS * (h + 1))
    for (let y = 0; y < h; y++) for (let q = layers[y]; q < layers[y + 1]; q++) starts[(grp[q] = sort ? groupOf(p, q * 24) : 0) * (h + 1) + y]++
    const next = new Uint32Array(starts.length)
    let at = 0
    for (let i = 0; i < starts.length; i++) { const c = starts[i]; starts[i] = next[i] = at; at += c }

    const { shapes, colors, lights, k12, k4 } = this
    shapes.reset(); colors.reset(); lights.reset()
    const rec = new Uint32Array(n * 2), li = lit ? new Uint32Array(n + (n & 1)) : null
    for (let y = 0; y < h; y++) for (let q = layers[y]; q < layers[y + 1]; q++) {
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
      const o = next[grp[q] * (h + 1) + y]++
      // 7 bits por eje para el bloque; la forma ocupa 5 más aquí y 16 en la otra palabra,
      // y el color 6 y 16: caben más entradas que quads tiene un trozo.
      rec[o * 2] = (bx | (by << 7) | (bz << 14) | ((s >>> 16) << 21) | ((k >>> 16) << 26)) >>> 0
      rec[o * 2 + 1] = ((s & 0xffff) | (k << 16)) >>> 0
      if (li) {
        for (let c = 0; c < 4; c++) k4[c] = lit![q * 4 + c]
        li[o] = lights.add(k4)
      }
    }
    const a1 = n, a2 = a1 + shapes.n * 6, a3 = a2 + colors.n * 2, a4 = a3 + (li ? li.length / 2 : 0)
    const data = new Uint32Array((a4 + lights.n * 2) * 2)
    data.set(rec)
    data.set(shapes.words.subarray(0, shapes.n * 12), a1 * 2)
    data.set(colors.words.subarray(0, colors.n * 4), a2 * 2)
    if (li) { data.set(li, a3 * 2); data.set(lights.words.subarray(0, lights.n * 4), a4 * 2) }
    return { quadPack: true, quads: n, origin: g.origin, data, at: [a1, a2, li ? a3 : 0], starts }
  }
}
