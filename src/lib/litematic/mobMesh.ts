// Mobs y demás entidades con cuerpo: de la clave de su aspecto (mobs.ts) a la malla.

import * as THREE from 'three'
import type { Mob } from './types'
import { shadeFor } from './blockEntities'

/** [matriz, x, y, z, ancho, alto, fondo, inflado, u, v, caras, espejo] */
type Caja = number[]
/** [modelo, textura, marcas, tinte?] o un bloque de verdad puesto encima */
type Capa = number[] | { b: string; m: number }

/** public/mobs.json; el formato lo explica tools/build-mobs.mjs. */
export interface MobData {
  v: string
  size: [number, number]
  tintes: Record<string, number>
  tex: number[][]
  mats: number[][]
  geos: { t: [number, number]; c: Caja[] }[]
  looks: Record<string, Capa[]>
}

const TRANSLUCIDA = 1, BRILLA = 2, TINTE_0 = 4, TINTE_1 = 8

export interface MobQuad { pos: number[]; uv: number[]; r: number; g: number; b: number; trans: boolean }
/** Un bloque que el mob lleva puesto (setas, calabaza): va con el atlas de bloques. */
export interface MobBloque { bloque: string; m: THREE.Matrix4 }

/** Variante que se usa si la del NBT no existe (un mod, un datapack). */
const DEFECTO: Record<string, string> = {
  cow: 'temperate', pig: 'temperate', chicken: 'temperate', frog: 'temperate', zombie_nautilus: 'temperate',
  wolf: 'pale|wild', cat: 'black', villager: 'plains|none', zombie_villager: 'plains|none', mooshroom: 'red',
  fox: 'red', panda: 'normal', salmon: 'medium', copper_golem: 'unaffected', shulker: 'down',
}

function capasDe(d: MobData, look: string): Capa[] | undefined {
  if (d.looks[look]) return d.looks[look]
  const id = look.split('|')[0]
  if (id.endsWith('_boat')) return d.looks[id.endsWith('_chest_boat') ? 'oak_chest_boat' : 'oak_boat']
  const cria = look.endsWith('|baby')
  // Un aldeano de un bioma que no conozcamos sigue teniendo su oficio.
  const resto = id === 'villager' || id === 'zombie_villager' ? look.replace(/^([^|]+)\|[^|]+/, '$1|plains') : ''
  for (const k of [resto, cria && look.slice(0, -5), cria && `${id}|${DEFECTO[id]}|baby`, `${id}|${DEFECTO[id]}`, id]) {
    if (k && d.looks[k]) return d.looks[k]
  }
  return undefined
}

// El desplegado de ModelPart.Cube: abajo, arriba, oeste, norte, este, sur. Cada
// esquina es [x, y, z] como 0/1 y [u, v] como índice en las listas de abajo.
const EJE = [1, 1, 0, 2, 0, 2]
const CARA: number[][][] = [
  [[1, 0, 1], [0, 0, 1], [0, 0, 0], [1, 0, 0]],
  [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]],
  [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
  [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
  [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
]
/** Separación de las dos caras de una lámina, en píxeles: sin ella parpadean. */
const LAMINA = 0.01

/** Área que comparten dos cuadriláteros del mismo plano, en las unidades de sus esquinas. */
function solape(a: number[], b: number[], n: number[]): number {
  // Ejes del plano: el primer lado de `a` y su perpendicular.
  const u = [a[3] - a[0], a[4] - a[1], a[5] - a[2]], l = Math.hypot(u[0], u[1], u[2]) || 1
  u[0] /= l; u[1] /= l; u[2] /= l
  const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  const plano = (p: number[]) => [0, 3, 6, 9].map(i => {
    const x = p[i] - a[0], y = p[i + 1] - a[1], z = p[i + 2] - a[2]
    return [x * u[0] + y * u[1] + z * u[2], x * w[0] + y * w[1] + z * w[2]]
  })
  const doble = (q: number[][]) => q.reduce((t, c, i) => { const e = q[(i + 1) % q.length]; return t + c[0] * e[1] - e[0] * c[1] }, 0)
  // Se recorta uno con los cuatro lados del otro.
  const Q = plano(b), sg = Math.sign(doble(Q))
  let P = plano(a)
  for (let i = 0; i < 4 && P.length; i++) {
    const c = Q[i], e = Q[(i + 1) % 4], f = (p: number[]) => ((e[0] - c[0]) * (p[1] - c[1]) - (e[1] - c[1]) * (p[0] - c[0])) * sg
    const R: number[][] = []
    P.forEach((p, k) => {
      const q = P[(k + 1) % P.length], x = f(p), y = f(q)
      if (x >= 0) R.push(p)
      if (x * y < 0) R.push([p[0] + (q[0] - p[0]) * x / (x - y), p[1] + (q[1] - p[1]) * x / (x - y)])
    })
    P = R
  }
  return Math.abs(doble(P)) / 2
}

// Lo que hay que sacar cada cara hacia fuera, en píxeles, para que no comparta plano con
// otra de su mob que se pinte antes: dos piezas al ras (la pata y el cuerpo del hoglin, las
// grietas del gólem) parpadeaban al mover la cámara. Gana la última, como en las capas del
// juego. Las que coinciden esquina a esquina ya salen en orden y no se separan. Depende
// solo del aspecto, así que se calcula una vez.
const SEPARA = new WeakMap<Capa[], Float32Array>()
function separa(capas: Capa[], quads: MobQuad[], normales: number[][], k: number): Float32Array {
  const hecho = SEPARA.get(capas)
  if (hecho) return hecho
  const s = new Float32Array(quads.length), px = quads.map(q => q.pos.map(x => (x * 16) / k))
  for (let j = 1; j < quads.length; j++) {
    const b = px[j], n = normales[j]
    const juntas: number[] = []   // a qué altura sobre la cara j quedan las que chocan con ella
    for (let i = 0; i < j; i++) {
      const m = normales[i]
      if (m[0] * n[0] + m[1] * n[1] + m[2] * n[2] < 0.99999) continue
      const a = px[i], h = (a[0] - b[0]) * n[0] + (a[1] - b[1]) * n[1] + (a[2] - b[2]) * n[2]
      if (Math.abs(h) > 0.1) continue
      if (a.every((x, e) => x === b[e])) s[j] = Math.max(s[j], s[i])
      else if (solape(a, b, n) > 0.01) juntas.push(h + s[i])
    }
    for (let v = 0; v < 8 && juntas.some(h => Math.abs(h - s[j]) < LAMINA / 2); v++) s[j] += LAMINA
  }
  SEPARA.set(capas, s)
  return s
}

const AUX = new THREE.Matrix4()
function matrizDe(d: MobData, i: number, base: THREE.Matrix4): THREE.Matrix4 {
  const m = d.mats[i]
  AUX.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1)
  return base.clone().multiply(AUX)
}

/** Quads de un mob centrado en (0,·,0), con los pies en y=0 y en bloques. */
export function buildMobLook(d: MobData, mob: Pick<Mob, 'look' | 'tintes' | 'yaw' | 'escala'>): { quads: MobQuad[]; bloques: MobBloque[] } {
  const quads: MobQuad[] = [], bloques: MobBloque[] = [], normales: number[][] = []
  const capas = capasDe(d, mob.look)
  if (!capas) return { quads, bloques }
  const k = mob.escala ?? 1
  // Las matrices ya traen al mob mirando a +Z, así que basta con −yaw.
  const base = new THREE.Matrix4().makeRotationY((-mob.yaw * Math.PI) / 180).multiply(new THREE.Matrix4().makeScale(k, k, k))
  const giro = new THREE.Matrix3(), n = new THREE.Vector3(), v = new THREE.Vector3()
  const [AW, AH] = d.size

  for (const capa of capas) {
    if (!Array.isArray(capa)) {
      // Unidades del bloque: la caja 0-1, no 0-16.
      bloques.push({ bloque: capa.b, m: new THREE.Matrix4().makeScale(1 / 16, 1 / 16, 1 / 16).multiply(matrizDe(d, capa.m, base)).multiply(new THREE.Matrix4().makeScale(16, 16, 16)) })
      continue
    }
    const [gi, ti, marcas] = capa
    const nombre = marcas & TINTE_0 ? mob.tintes?.[0] : marcas & TINTE_1 ? mob.tintes?.[1] : undefined
    const rgb = nombre ? d.tintes[nombre] ?? 0xffffff : capa[3] ?? 0xffffff
    const R = ((rgb >> 16) & 255) / 255, G = ((rgb >> 8) & 255) / 255, B = (rgb & 255) / 255
    const { t: [tw, th], c } = d.geos[gi]
    const [ax, ay, , , ox, oy, W, H] = d.tex[ti]
    for (const [mi, x, y, z, w, h, f, g, u, vv, caras, espejo] of c) {
      const M = matrizDe(d, mi, base)
      giro.setFromMatrix4(M)
      const ini = [x - g, y - g, z - g], fin = [x + w + g, y + h + g, z + f + g]
      const U: number[][] = [[u + f, u + f + w], [u + f + w, u + f + 2 * w], [u, u + f], [u + f, u + f + w], [u + f + w, u + 2 * f + w], [u + 2 * f + w, u + 2 * f + 2 * w]]
      for (let i = 0; i < 6; i++) {
        if (!(caras & (1 << i))) continue
        const eje = EJE[i]
        // De qué lado de la caja cae: el espejo cambia el este por el oeste.
        const lado = (CARA[i][0][eje] ? 1 : -1) * (espejo && eje === 0 ? -1 : 1)
        n.set(0, 0, 0).setComponent(eje, lado).applyMatrix3(giro).normalize()
        const s = marcas & BRILLA ? 1 : shadeFor(n.x, n.y, n.z)
        const [v0, v1] = i === 0 ? [vv, vv + f] : i === 1 ? [vv + f, vv] : [vv + f, vv + f + h]
        const pos: number[] = [], uv: number[] = []
        for (let q = 0; q < 4; q++) {
          const e = CARA[i][q]
          const p = [e[0] !== espejo ? fin[0] : ini[0], e[1] ? fin[1] : ini[1], e[2] ? fin[2] : ini[2]]
          if (fin[eje] === ini[eje]) p[eje] += lado * LAMINA
          v.set(p[0], p[1], p[2]).applyMatrix4(M)
          pos.push(v.x / 16, v.y / 16, v.z / 16)
          const tu = q === 0 || q === 3 ? U[i][1] : U[i][0], tv = q < 2 ? v0 : v1
          uv.push((ax - ox + (tu * W) / tw) / AW, (ay - oy + (tv * H) / th) / AH)
        }
        normales.push([n.x, n.y, n.z])
        quads.push({ pos, uv, r: R * s, g: G * s, b: B * s, trans: !!(marcas & TRANSLUCIDA) })
      }
    }
  }
  const s = separa(capas, quads, normales, k)
  quads.forEach((q, i) => {
    if (s[i]) for (let e = 0; e < 12; e++) q.pos[e] += (normales[i][e % 3] * s[i] * k) / 16
  })
  return { quads, bloques }
}
