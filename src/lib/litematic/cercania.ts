// A cuántos bloques está la cámara de lo más cercano que se ve de la build. De ahí sale
// la velocidad con la que se mueve (ver updateFly en SchematicViewer.ts): lejos, deprisa;
// pegada a una pared, despacio.
import { isAir } from './types'
import type { SchematicModel } from './types'
import type { SliceRange } from './buildMesh'

export class Cercania {
  private aire: Uint8Array
  private ocupadas: Uint32Array           // secciones de 16x16x16 con algo que no es aire
  private cotas: Float32Array             // de cada una, lo cerca que puede estar (al cuadrado)
  private celdas = new Uint16Array(4096)

  constructor(readonly model: SchematicModel) {
    this.aire = Uint8Array.from(model.palette, (s) => (!s || isAir(s.name) ? 1 : 0))
    const g = model.blocks, vals = new Uint16Array(256), oc: number[] = []
    for (let s = 0, n = g.sx * g.sy * g.sz; s < n; s++) {
      const k = g.sectionValues(s, vals)
      let algo = k < 0
      for (let j = 0; j < k && !algo; j++) algo = !this.aire[vals[j]]
      if (algo) oc.push(s)
    }
    this.ocupadas = Uint32Array.from(oc)
    this.cotas = new Float32Array(oc.length)
  }

  /**
   * Distancia desde el punto (coordenadas de la rejilla) al bloque más cercano dentro
   * del corte. 0 si está dentro de uno; Infinity si no se ve ninguno.
   */
  distancia(px: number, py: number, pz: number, corte: SliceRange): number {
    const g = this.model.blocks, oc = this.ocupadas, cotas = this.cotas
    const [x0, x1] = corte.x, [y0, y1] = corte.y, [z0, z1] = corte.z
    // Lo que falta en un eje para llegar al tramo de celdas [a, b].
    const hueco = (p: number, a: number, b: number) => (p < a ? a - p : p > b + 1 ? p - b - 1 : 0)
    let primera = -1, cota = Infinity
    for (let i = 0; i < oc.length; i++) {
      const s = oc[i], bx = (s % g.sx) << 4, r = Math.floor(s / g.sx), bz = (r % g.sz) << 4, by = Math.floor(r / g.sz) << 4
      const ax = Math.max(bx, x0), cx = Math.min(bx + 15, x1), ay = Math.max(by, y0), cy = Math.min(by + 15, y1), az = Math.max(bz, z0), cz = Math.min(bz + 15, z1)
      if (ax > cx || ay > cy || az > cz) { cotas[i] = Infinity; continue }
      const dx = hueco(px, ax, cx), dy = hueco(py, ay, cy), dz = hueco(pz, az, cz)
      const d = cotas[i] = dx * dx + dy * dy + dz * dz
      if (d < cota) { cota = d; primera = i }
    }
    if (primera < 0) return Infinity
    // La más cercana primero: así casi todas las demás se descartan sin abrirlas.
    let mejor = this.enSeccion(oc[primera], px, py, pz, corte, Infinity)
    for (let i = 0; i < oc.length && mejor > 0; i++) {
      if (i !== primera && cotas[i] < mejor) mejor = this.enSeccion(oc[i], px, py, pz, corte, mejor)
    }
    return Math.sqrt(mejor)
  }

  private enSeccion(s: number, px: number, py: number, pz: number, corte: SliceRange, mejor: number): number {
    const g = this.model.blocks, c = this.celdas, aire = this.aire
    g.section(s, c)
    const bx = (s % g.sx) << 4, r = Math.floor(s / g.sx), bz = (r % g.sz) << 4, by = Math.floor(r / g.sz) << 4
    for (let y = Math.max(by, corte.y[0]); y <= Math.min(by + 15, corte.y[1]); y++) {
      const dy = Math.max(y - py, py - y - 1, 0), d1 = dy * dy
      if (d1 >= mejor) continue
      for (let z = Math.max(bz, corte.z[0]); z <= Math.min(bz + 15, corte.z[1]); z++) {
        const dz = Math.max(z - pz, pz - z - 1, 0), d2 = d1 + dz * dz
        if (d2 >= mejor) continue
        const fila = ((y & 15) << 8) | ((z & 15) << 4)
        for (let x = Math.max(bx, corte.x[0]); x <= Math.min(bx + 15, corte.x[1]); x++) {
          if (aire[c[fila | (x & 15)]]) continue
          const dx = Math.max(x - px, px - x - 1, 0), d = d2 + dx * dx
          if (d < mejor) mejor = d
        }
      }
    }
    return mejor
  }
}
