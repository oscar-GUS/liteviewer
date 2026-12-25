// Luz por celda para el modo exhibición, como la de Minecraft: luz de cielo y luz
// de bloque de 0 a 15 que se propagan de celda en celda perdiendo 1 por paso, sin
// atravesar lo macizo. La calcula el worker una vez por build (solo si la malla se
// pide con luz, ver MeshOptions.light) y meshRegion la lee para hornear en cada
// vértice la luz de sus celdas vecinas (el "smooth lighting" de vanilla).
//
// - Cielo: cada columna recibe 15 desde arriba hasta el primer bloque que la tapa.
//   Lo de alrededor del volumen cuenta como cielo abierto (la build está en un
//   mundo, no en una caja), y desde ahí se reparte por los huecos: bajo un tejado
//   se va apagando, y en un sótano sin aberturas no entra.
// - Bloque: desde cada emisor (antorchas, farolillos, lava...) con su nivel.
// - Lo macizo (cubos enteros opacos) no deja pasar ni recibe. Las caras enteras de
//   los bloques parciales tampoco dejan pasar por ese lado: una losa de abajo corta
//   la luz que baja, y un tejado de escaleras deja la casa a oscuras como en vanilla.
//   Hojas y agua restan uno más por celda.
//
// Se calcula por trozos de CH³ celdas, cuando se piden: la luz se apaga en 14 pasos,
// así que a un trozo solo le afecta lo que tiene a HALO celdas, y del resto de la build
// basta con saber hasta dónde baja el cielo en cada columna. Sale exactamente lo mismo
// que calculándola de golpe, que eran un byte por celda, aire incluido: 456 MB en Space
// Valkyria. Aquí las secciones de 16³ con la misma luz en todas sus celdas (el aire de
// fuera, lo macizo) no guardan ninguna.

import type { BlockGrid } from './blockGrid'

/** Lo que la propagación necesita de cada entrada de paleta. */
export interface LightPalette {
  /** No deja pasar la luz (cubo entero opaco). */
  opaque: Uint8Array
  /** Caras enteras del propio bloque (bit d = dirección d, como NEIGHBOR): por ahí no pasa. */
  faces: Uint8Array
  /** Lo que resta de más al entrar en la celda (hojas y agua: 1). */
  decay: Uint8Array
  /** Nivel de luz que emite (0 = nada). */
  emit: Uint8Array
}

// Desplazamientos de las 6 direcciones (como NEIGHBOR en buildMesh.ts: +X, -X, +Y, -Y, +Z, -Z).
const DX = [1, -1, 0, 0, 0, 0], DY = [0, 0, 1, -1, 0, 0], DZ = [0, 0, 0, 0, 1, -1]

const CH = 64
const HALO = 16
// Memoria para la luz ya calculada. Si no cabe se suelta la que hace más que no se usa.
const MAX_BYTES = 256 * 1048576

interface LightChunk {
  /** Por sección de 16³ del trozo: su luz si es la misma en todas las celdas, o -1. */
  uni: Int16Array
  data: (Uint8Array | null)[]
  bytes: number
}

/** Luz de cada celda de la build: cielo << 4 | bloque. Las celdas opacas quedan a 0. */
export class LightField {
  private readonly W: number
  private readonly H: number
  private readonly L: number
  private readonly nx: number
  private readonly nz: number
  private hm: Int32Array | null = null
  private readonly chunks = new Map<number, LightChunk>()
  private bytes = 0
  // Búferes del trozo en curso.
  private cells = new Uint16Array(0)
  private out = new Uint8Array(0)
  // Cola de celdas por repartir. Crece si hace falta (una celda puede entrar
  // varias veces si luego le llega más luz por otro camino).
  private q = new Int32Array(1 << 16)
  private qh = 0
  private qt = 0

  constructor(private readonly blocks: BlockGrid, private readonly lp: LightPalette) {
    this.W = blocks.width; this.H = blocks.height; this.L = blocks.length
    this.nx = Math.ceil(this.W / CH); this.nz = Math.ceil(this.L / CH)
  }

  /** La luz de una caja (incluida), con los mismos parámetros que BlockGrid.readBox. */
  readBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, out: Uint8Array, at0: number, strideZ: number, strideY: number): void {
    if (this.readFresh(x0, y0, z0, x1, y1, z1, out, at0, strideZ, strideY)) return
    for (let sy = y0 >> 4; sy <= y1 >> 4; sy++) {
      const ya = Math.max(y0, sy << 4), yb = Math.min(y1, (sy << 4) + 15)
      for (let sz = z0 >> 4; sz <= z1 >> 4; sz++) {
        const za = Math.max(z0, sz << 4), zb = Math.min(z1, (sz << 4) + 15)
        for (let sx = x0 >> 4; sx <= x1 >> 4; sx++) {
          const c = this.chunk(sx >> 2, sy >> 2, sz >> 2)
          const s = ((sy & 3) << 4) | ((sz & 3) << 2) | (sx & 3)
          const u = c.uni[s], d = c.data[s]
          const xa = Math.max(x0, sx << 4), n = Math.min(x1, (sx << 4) + 15) - xa + 1
          for (let y = ya; y <= yb; y++) {
            for (let z = za; z <= zb; z++) {
              const w = at0 + (y - y0) * strideY + (z - z0) * strideZ + (xa - x0)
              if (!d) { out.fill(u, w, w + n); continue }
              const i = ((y & 15) << 8) | ((z & 15) << 4) | (xa & 15)
              for (let j = 0; j < n; j++) out[w + j] = d[i + j]
            }
          }
        }
      }
    }
  }

  // Un trozo entero con su margen de una celda, que es lo que pide la malla. Al calcular
  // un trozo, el halo deja buena también la luz de ese margen (a 15 celdas del borde de
  // la caja ya no llega nada de fuera), así que sale todo de una vez. Pasando por los
  // vecinos había que calcularlos también, y con la malla repartida entre varios workers
  // cada uno acababa calculando la build casi entera.
  private readFresh(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, out: Uint8Array, at0: number, strideZ: number, strideY: number): boolean {
    const ix = (x0 + 1) >> 6, iy = (y0 + 1) >> 6, iz = (z0 + 1) >> 6
    if (x1 > (ix + 1) * CH || y1 > (iy + 1) * CH || z1 > (iz + 1) * CH) return false
    const id = (iy * this.nz + iz) * this.nx + ix
    let miss = false
    for (let y = y0 >> 6; y <= y1 >> 6; y++) for (let z = z0 >> 6; z <= z1 >> 6; z++) for (let x = x0 >> 6; x <= x1 >> 6; x++) {
      if (!this.chunks.has((y * this.nz + z) * this.nx + x)) miss = true
    }
    if (!miss) return false
    if (this.boxId !== id) {   // la malla lee el trozo por partes: con calcularlo una vez basta
      const old = this.chunks.get(id)
      if (old) { this.chunks.delete(id); this.bytes -= old.bytes; if (id === this.lastId) this.lastId = -1 }
      this.chunk(ix, iy, iz)
    }
    const b = this.box, n = x1 - x0 + 1
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const w = at0 + (y - y0) * strideY + (z - z0) * strideZ
      if (!b) { out.fill(0xf0, w, w + n); continue }
      const i = ((y - b.y0) * b.l + (z - b.z0)) * b.w + (x0 - b.x0)
      for (let j = 0; j < n; j++) out[w + j] = this.out[i + j]
    }
    return true
  }

  // Caja del último trozo calculado, que sigue en `out` (null: era todo cielo abierto).
  private box: { x0: number; y0: number; z0: number; w: number; l: number } | null = null
  private boxId = -1
  private lastId = -1
  private last: LightChunk | null = null
  private chunk(ix: number, iy: number, iz: number): LightChunk {
    const id = (iy * this.nz + iz) * this.nx + ix
    if (id === this.lastId) return this.last!
    let c = this.chunks.get(id)
    if (c) this.chunks.delete(id)   // al final: es la última usada
    else {
      c = this.compute(ix * CH, iy * CH, iz * CH)
      this.bytes += c.bytes
      for (const [k, o] of this.chunks) {
        if (this.bytes <= MAX_BYTES) break
        this.chunks.delete(k)
        this.bytes -= o.bytes
      }
    }
    this.chunks.set(id, c)
    this.lastId = id
    this.last = c
    return c
  }

  // Columna a columna desde arriba: el cielo llega sin perder nada hasta lo que la
  // tapa. La primera altura (desde abajo) que tiene cielo directo en esa columna.
  private heights(): Int32Array {
    if (this.hm) return this.hm
    const { W, H, L, blocks } = this
    const { opaque, faces, decay } = this.lp
    const hm = new Int32Array(W * L)
    const tmp = new Uint16Array(4096)
    // Lo que no corta nada: una sección entera de ello se salta.
    const open = (p: number) => !opaque[p] && !decay[p] && !(faces[p] & 12)
    for (let sz = 0; sz < blocks.sz; sz++) for (let sx = 0; sx < blocks.sx; sx++) {
      const nx = Math.min(16, W - (sx << 4)), nz = Math.min(16, L - (sz << 4))
      const done = new Uint8Array(256)
      let left = nx * nz
      for (let sy = blocks.sy - 1; sy >= 0 && left > 0; sy--) {
        const s = (sy * blocks.sz + sz) * blocks.sx + sx, u = blocks.uniform(s)
        if (u >= 0 && open(u)) continue
        blocks.section(s, tmp)
        for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
          const k = (z << 4) | x
          if (done[k]) continue
          for (let y = Math.min(15, H - 1 - (sy << 4)); y >= 0; y--) {
            const p = tmp[(y << 8) | k]
            let h = -1
            // Una cara entera arriba (losa de arriba, tejado) corta el cielo de esta celda.
            if (opaque[p] || decay[p] || faces[p] & 4) h = (sy << 4) + y + 1
            // La de abajo, entera, deja la celda con cielo pero no lo pasa.
            else if (faces[p] & 8) h = (sy << 4) + y
            if (h < 0) continue
            hm[((sz << 4) + z) * W + (sx << 4) + x] = h
            done[k] = 1; left--
            break
          }
        }
      }
    }
    this.hm = hm
    return hm
  }

  private push(c: number): void {
    if (this.qt === this.q.length) {
      const { q, qh } = this
      if (qh > q.length >> 1) { q.copyWithin(0, qh, this.qt); this.qt -= qh; this.qh = 0 }
      else { const n = new Int32Array(q.length * 2); n.set(q); this.q = n }
    }
    this.q[this.qt++] = c
  }

  private compute(cx0: number, cy0: number, cz0: number): LightChunk {
    const { W, H, L, blocks } = this
    const { opaque, faces, decay, emit } = this.lp
    const hm = this.heights()
    const uni = new Int16Array(64).fill(0), data: (Uint8Array | null)[] = new Array(64).fill(null)

    // La caja que se calcula: el trozo y HALO celdas alrededor.
    const x0 = Math.max(0, cx0 - HALO), x1 = Math.min(W, cx0 + CH + HALO)
    const y0 = Math.max(0, cy0 - HALO), y1 = Math.min(H, cy0 + CH + HALO)
    const z0 = Math.max(0, cz0 - HALO), z1 = Math.min(L, cz0 + CH + HALO)
    // Todo por encima de lo que tapa el cielo y sin nada que dé luz: cielo abierto.
    let top = 0
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) { const h = hm[z * W + x]; if (h > top) top = h }
    const vals = new Uint16Array(256)
    const lit = (sy: number, sz: number, sx: number): boolean => {
      const n = blocks.sectionValues((sy * blocks.sz + sz) * blocks.sx + sx, vals)
      if (n < 0) return true
      for (let j = 0; j < n; j++) if (emit[vals[j]]) return true
      return false
    }
    let emits = false
    for (let sy = y0 >> 4; sy <= (y1 - 1) >> 4 && !emits; sy++)
      for (let sz = z0 >> 4; sz <= (z1 - 1) >> 4 && !emits; sz++)
        for (let sx = x0 >> 4; sx <= (x1 - 1) >> 4 && !emits; sx++) emits = lit(sy, sz, sx)
    // (Contando la capa de debajo, que también se lee de aquí: ver readFresh.)
    this.box = null
    this.boxId = ((cy0 / CH) * this.nz + cz0 / CH) * this.nx + cx0 / CH
    if ((cy0 - 1 >= top || top === 0) && !emits) { uni.fill(0xf0); return { uni, data, bytes: 256 } }

    const w = x1 - x0, h = y1 - y0, l = z1 - z0, wl = w * l, n = wl * h
    if (this.cells.length < n) { this.cells = new Uint16Array(n); this.out = new Uint8Array(n) }
    this.box = { x0, y0, z0, w, l }
    const cells = this.cells, out = this.out
    blocks.readBox(x0, y0, z0, x1 - 1, y1 - 1, z1 - 1, cells, 0, w, wl)
    this.qh = this.qt = 0

    // ── Cielo ──
    for (let y = 0; y < h; y++) for (let z = 0; z < l; z++) {
      const hr = (z + z0) * W + x0, r = (y * l + z) * w, gy = y + y0
      for (let x = 0; x < w; x++) out[r + x] = gy >= hm[hr + x] ? 0xf0 : 0
    }
    // Semillas: las celdas con cielo directo que tienen al lado (o debajo) una que no
    // lo tiene. Con el mapa de alturas basta mirar las columnas vecinas.
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const b = hm[z * W + x]
        if (b >= y1) continue
        let t = b   // hasta dónde (sin incluir) hay vecinas sin cielo a la misma altura
        if (x > 0) t = Math.max(t, hm[z * W + x - 1])
        if (x < W - 1) t = Math.max(t, hm[z * W + x + 1])
        if (z > 0) t = Math.max(t, hm[(z - 1) * W + x])
        if (z < L - 1) t = Math.max(t, hm[(z + 1) * W + x])
        const c = (z - z0) * w + (x - x0)
        for (let y = Math.max(b, y0); y < Math.min(t, y1); y++) this.push((y - y0) * wl + c)
        if (b > y0) this.push((b - y0) * wl + c)   // hacia abajo, lo que haya bajo la columna
      }
    }
    // Los lados del volumen dan al aire libre: lo que no tiene cielo directo recibe 14
    // desde fuera si su cara hacia fuera lo deja pasar.
    const fromOutside = (x: number, y: number, z: number, d: number) => {
      const c = (y * l + z) * w + x
      const p = cells[c]
      if (opaque[p] || faces[p] & (1 << d)) return
      const lv = 14 - decay[p]
      if (lv > out[c] >> 4) { out[c] = (lv << 4) | (out[c] & 15); this.push(c) }
    }
    for (let y = 0; y < h; y++) {
      for (let z = 0; z < l; z++) { if (x0 === 0) fromOutside(0, y, z, 1); if (W > 1 && x1 === W) fromOutside(w - 1, y, z, 0) }
      for (let x = 0; x < w; x++) { if (z0 === 0) fromOutside(x, y, 0, 5); if (L > 1 && z1 === L) fromOutside(x, y, l - 1, 4) }
    }
    this.spread(true, w, h, l)

    // ── Bloque ──
    if (emits) {
      this.qh = this.qt = 0
      for (let c = 0; c < n; c++) {
        const lv = emit[cells[c]]
        if (lv && lv > (out[c] & 15)) { out[c] = (out[c] & 0xf0) | lv; this.push(c) }
      }
      this.spread(false, w, h, l)
    }

    // ── Guardar: solo el trozo, sin el halo ──
    let bytes = 256
    for (let s = 0; s < 64; s++) {
      const ax = cx0 + ((s & 3) << 4), az = cz0 + (((s >> 2) & 3) << 4), ay = cy0 + ((s >> 4) << 4)
      const ex = Math.min(16, W - ax), ey = Math.min(16, H - ay), ez = Math.min(16, L - az)
      if (ex <= 0 || ey <= 0 || ez <= 0) continue
      const o0 = ((ay - y0) * l + (az - z0)) * w + (ax - x0), first = out[o0]
      let same = true
      for (let y = 0; y < ey && same; y++) for (let z = 0; z < ez && same; z++) {
        for (let i = o0 + y * wl + z * w, e = i + ex; i < e; i++) if (out[i] !== first) { same = false; break }
      }
      if (same) { uni[s] = first; continue }
      const d = new Uint8Array(4096)
      for (let y = 0; y < ey; y++) for (let z = 0; z < ez; z++) {
        const i = o0 + y * wl + z * w
        d.set(out.subarray(i, i + ex), (y << 8) | (z << 4))
      }
      uni[s] = -1
      data[s] = d
      bytes += 4096
    }
    return { uni, data, bytes }
  }

  // Reparte lo que hay en la cola: cada vecina que lo deja pasar recibe uno menos
  // (más lo que reste ella). sky: el nibble del cielo; si no, el del bloque.
  private spread(sky: boolean, W: number, H: number, L: number): void {
    const { opaque, faces, decay } = this.lp
    const blocks = this.cells, out = this.out, WL = W * L
    const sh = sky ? 4 : 0
    while (this.qh < this.qt) {
      const c = this.q[this.qh++]
      const lv = (out[c] >> sh) & 15
      if (lv <= 1) continue
      const x = c % W, z = ((c / W) | 0) % L, y = (c / WL) | 0
      const pc = blocks[c]
      // Un emisor macizo (piedra luminosa) sí da luz hacia fuera.
      const own = opaque[pc] ? 0 : faces[pc]
      for (let d = 0; d < 6; d++) {
        if (own & (1 << d)) continue
        const nx = x + DX[d], ny = y + DY[d], nz = z + DZ[d]
        if (nx < 0 || ny < 0 || nz < 0 || nx >= W || ny >= H || nz >= L) continue
        const n = ny * WL + nz * W + nx
        const pn = blocks[n]
        if (opaque[pn] || faces[pn] & (1 << (d ^ 1))) continue
        const nl = lv - 1 - decay[pn]
        if (nl <= ((out[n] >> sh) & 15)) continue
        out[n] = sky ? (nl << 4) | (out[n] & 15) : (out[n] & 0xf0) | nl
        this.push(n)
      }
    }
  }
}
