// Huella de una schematic para detectar duplicados: dimensiones + histograma de
// bloques (cuántos de cada tipo, sin aire) + hash de la firma canónica + huella
// de FORMA (qué celdas están ocupadas, dé igual con qué bloque).
import type { SchematicModel } from './types'
import { isAir } from './types'

export interface SchematicFingerprint {
  hash:   string                  // sha-256 hex de la firma canónica (match exacto = misma build)
  w:      number
  h:      number
  l:      number
  total:  number                  // bloques no-aire
  blocks: Record<string, number>  // histograma id->cantidad
  forma?: HuellaForma | null      // sin ella (huellas viejas) solo se compara la mezcla
}

// Huella de forma. Cada bloque se describe por qué celdas de su alrededor (cubo de
// 5×5×5) están ocupadas, sin mirar de qué bloque son, y cada uno de esos dibujos
// se reduce a un número que no cambia al girar la build ni al ponerla en espejo.
// Dos builds con la misma forma comparten casi todos sus dibujos aunque una esté
// girada, desplazada, dentro de una caja más grande o hecha con otros materiales.
// Guardar todos ocuparía demasiado: bastan los `MUESTRAS_FORMA` números más bajos
// (bottom-k), que son una muestra al azar pero la misma en todas las builds.
export interface HuellaForma {
  n: number   // dibujos distintos en total
  m: string   // los más bajos, en base36 y separados por comas (de menor a mayor)
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function computeFingerprint(m: SchematicModel): Promise<SchematicFingerprint> {
  const blocks: Record<string, number> = {}
  let total = 0
  const cuenta = m.blocks.counts(m.palette.length)
  for (let i = 0; i < cuenta.length; i++) {
    const bs = m.palette[i]
    if (!cuenta[i] || !bs || isAir(bs.name)) continue
    blocks[bs.name] = (blocks[bs.name] ?? 0) + cuenta[i]
    total += cuenta[i]
  }
  const canon = `${m.width}x${m.height}x${m.length}|` +
    Object.keys(blocks).sort().map(k => `${k}:${blocks[k]}`).join(',')
  return { hash: await sha256Hex(canon), w: m.width, h: m.height, l: m.length, total, blocks, forma: huellaForma(m) }
}

// ─── Forma ────────────────────────────────────────────────────────────────────

const MUESTRAS_FORMA = 128
// Celdas (ancho·alto·largo) a partir de las que no se calcula: son 3 bytes por
// celda y en un móvil dejaría la pestaña sin memoria. Se compara solo la mezcla.
const MAX_VOLUMEN_FORMA = 64_000_000

// Las 8 simetrías en planta (4 giros × espejo). CAPA[s] traduce una capa de 3×3
// celdas (9 bits) y ESQUINA[s] las cuatro esquinas en planta del cubo.
const CAPA: Uint16Array[] = []
const ESQUINA: number[][] = []
for (let s = 0; s < 8; s++) {
  const mover = (x: number, z: number): [number, number] => {
    let a = s & 4 ? -x : x, b = z
    for (let r = 0; r < (s & 3); r++) [a, b] = [-b, a]
    return [a, b]
  }
  const capa = new Uint16Array(512)
  for (let m = 0; m < 512; m++) {
    let o = 0
    for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) {
      if (!(m & (1 << ((z + 1) * 3 + x + 1)))) continue
      const [a, b] = mover(x, z)
      o |= 1 << ((b + 1) * 3 + a + 1)
    }
    capa[m] = o
  }
  CAPA.push(capa)
  const esquinas: number[] = []
  for (let z = -1; z <= 1; z += 2) for (let x = -1; x <= 1; x += 2) {
    const [a, b] = mover(x, z)
    esquinas.push(((b + 1) >> 1) * 2 + ((a + 1) >> 1))
  }
  ESQUINA.push(esquinas)
}

function mezclar(h: number, v: number): number {
  h = Math.imul(h ^ v, 0x9E3779B1); h ^= h >>> 15
  h = Math.imul(h, 0x85EBCA6B)
  return h ^ (h >>> 13)
}

const girar = (m: number, s: number) =>
  CAPA[s][m & 511] | (CAPA[s][(m >>> 9) & 511] << 9) | (CAPA[s][(m >>> 18) & 511] << 18)

export function huellaForma(m: SchematicModel): HuellaForma | null {
  const { width: W, height: H, length: L } = m
  if (W * H * L > MAX_VOLUMEN_FORMA) return null
  const aire = m.palette.map(p => !p || isAir(p.name))

  // Ocupación con dos celdas de margen, para no tener que mirar los bordes.
  const PW = W + 4, PL = L + 4, PH = H + 4, A = PW * PL
  const occ = new Uint8Array(A * PH)
  const plano = new Uint16Array(W * L)
  for (let y = 0; y < H; y++) {
    m.blocks.readBox(0, y, 0, W - 1, y, L - 1, plano, 0, W, W * L)
    for (let z = 0, i = 0; z < L; z++) for (let x = 0; x < W; x++, i++) {
      if (!aire[plano[i]]) occ[(y + 2) * A + (z + 2) * PW + x + 2] = 1
    }
  }
  // Capa de 3×3 alrededor de cada celda, en 9 bits.
  const capa = new Uint16Array(A * PH)
  for (let y = 2; y < PH - 2; y++) for (let z = 1; z < PL - 1; z++) for (let x = 1; x < PW - 1; x++) {
    const i = y * A + z * PW + x
    capa[i] = occ[i - PW - 1] | occ[i - PW] << 1 | occ[i - PW + 1] << 2
            | occ[i - 1] << 3 | occ[i] << 4 | occ[i + 1] << 5
            | occ[i + PW - 1] << 6 | occ[i + PW] << 7 | occ[i + PW + 1] << 8
  }
  // El cubo de 5×5×5 son los ocho cubos de 3×3×3 centrados en sus esquinas.
  const esquinas: number[] = []
  for (let y = -1; y <= 1; y += 2) for (let z = -1; z <= 1; z += 2) for (let x = -1; x <= 1; x += 2) {
    esquinas.push(y * A + z * PW + x)
  }
  const vistos = new Set<number>(), dibujos = new Set<number>()
  const v = new Int32Array(8), w = new Int32Array(8)
  for (let y = 2; y < PH - 2; y++) for (let z = 2; z < PL - 2; z++) for (let x = 2; x < PW - 2; x++) {
    const i = y * A + z * PW + x
    if (!occ[i]) continue
    let k1 = 1, k2 = 2
    for (let j = 0; j < 8; j++) {
      const c = i + esquinas[j]
      v[j] = capa[c - A] | capa[c] << 9 | capa[c + A] << 18
      k1 = mezclar(k1, v[j])
      k2 = (Math.imul(k2, 31) + v[j]) | 0
    }
    const clave = (k1 >>> 0) * 2097152 + ((k2 >>> 0) & 2097151)
    if (vistos.has(clave)) continue
    vistos.add(clave)
    // El más bajo de las ocho simetrías: así da igual hacia dónde mire la build.
    let menor = Infinity
    for (let s = 0; s < 8; s++) {
      for (let j = 0; j < 8; j++) w[(j & 4) + ESQUINA[s][j & 3]] = girar(v[j], s)
      let h = 1
      for (let j = 0; j < 8; j++) h = mezclar(h, w[j])
      h >>>= 0
      if (h < menor) menor = h
    }
    dibujos.add(menor)
  }
  if (dibujos.size === 0) return null
  const muestra = Array.from(dibujos).sort((a, b) => a - b).slice(0, MUESTRAS_FORMA)
  return { n: dibujos.size, m: muestra.map(h => h.toString(36)).join(',') }
}

// Las muestras se leen muchas veces al comparar todas con todas: se abren una vez.
const abiertas = new WeakMap<HuellaForma, number[]>()
function muestraDe(f: HuellaForma): number[] {
  let a = abiertas.get(f)
  if (!a) { a = f.m.split(',').map(x => parseInt(x, 36)); abiertas.set(f, a) }
  return a
}

// Con menos dibujos que estos la forma no dice nada (una carretera, un muro liso),
// y en las builds planas tampoco: todos los pixel art tienen la misma.
const MIN_DIBUJOS = 60
const GROSOR_PLANO = 3

/** ¿La forma sirve para comparar esta build? */
export function formaUtil(f: SchematicFingerprint): boolean {
  return !!f.forma && f.forma.n >= MIN_DIBUJOS && Math.min(f.w, f.h, f.l) > GROSOR_PLANO
}

/** Parte de los dibujos que comparten dos builds, 0..1 (Jaccard estimado). */
export function similitudForma(a: SchematicFingerprint, b: SchematicFingerprint): number {
  if (!formaUtil(a) || !formaUtil(b)) return 0
  const x = muestraDe(a.forma!), y = muestraDe(b.forma!)
  // De la unión de las dos muestras cuentan solo los más bajos.
  let i = 0, j = 0, vistos = 0, comunes = 0
  while (vistos < MUESTRAS_FORMA && (i < x.length || j < y.length)) {
    const p = i < x.length ? x[i] : Infinity, q = j < y.length ? y[j] : Infinity
    if (p === q) { comunes++; i++; j++ } else if (p < q) i++; else j++
    vistos++
  }
  return vistos ? comunes / vistos : 0
}

// Umbrales, medidos el 22-dic-2026 comparando todas con todas (1.182 fichas, casi
// 700.000 parejas). Dos builds que no tienen nada que ver comparten menos del 10 %
// de los dibujos; desde el 35 % todas las parejas que salieron eran la misma build
// retocada, versiones suyas o variantes del mismo diseño.
export const UMBRAL_MEZCLA = 0.9
export const UMBRAL_FORMA  = 0.35

export interface Parecido {
  /** Mezcla de bloques, 0..1. */
  mezcla: number
  /** Forma, 0..1 (0 si no se puede comparar). */
  forma: number
  /** Para ordenar: junta las dos medidas en una sola escala, 0..1. */
  peso: number
}

/** Compara dos huellas y devuelve null si no se parecen lo bastante para avisar. */
export function compararHuellas(a: SchematicFingerprint, b: SchematicFingerprint): Parecido | null {
  const forma = similitudForma(a, b)
  // Poda por VOLUMEN antes de comparar histogramas. La similitud de mezcla es
  //   composicion * (0.5 + 0.5 * volRatio),  con composicion <= 1
  // así que para llegar al umbral 0.9 hace falta volRatio >= 0.8 SÍ O SÍ. (Ojo si se
  // toca fingerprintSimilarity: hay que recalcular esto o se dejaría pares fuera.)
  if (forma < UMBRAL_FORMA && a.hash !== b.hash) {
    const va = a.w * a.h * a.l, vb = b.w * b.h * b.l
    if (Math.min(va, vb) < Math.max(va, vb) * (2 * UMBRAL_MEZCLA - 1)) return null
  }
  const mezcla = fingerprintSimilarity(a, b)
  if (forma < UMBRAL_FORMA && mezcla < UMBRAL_MEZCLA) return null
  const peso = Math.max(mezcla >= UMBRAL_MEZCLA ? mezcla : 0, forma >= UMBRAL_FORMA ? (1 + forma) / 2 : 0)
  return { mezcla, forma, peso }
}

// Similitud 0..1 entre dos huellas. Hash igual = 1 (misma build). Si no, similitud
// de COMPOSICIÓN (Bray-Curtis sobre proporciones normalizadas), penalizada por
// diferencia de volumen.
//
// Antes usábamos coseno de los conteos crudos, pero en builds de terreno el bloque
// mayoritario (piedra de la base subterránea) domina el vector en ambas y el coseno
// se quedaba altísimo aunque el resto no tuviera nada que ver (p.ej. una cascada y
// un volcán daban 92%). Normalizando a proporciones y midiendo la diferencia de
// mezcla, dos builds distintos divergen y solo los duplicados reales quedan ≈1.
export function fingerprintSimilarity(a: SchematicFingerprint, b: SchematicFingerprint): number {
  if (a.hash === b.hash) return 1

  const sumA = a.total || Object.values(a.blocks).reduce((x, y) => x + y, 0) || 1
  const sumB = b.total || Object.values(b.blocks).reduce((x, y) => x + y, 0) || 1

  // L1 entre las distribuciones de proporciones (0 = idénticas, 2 = disjuntas).
  let l1 = 0
  const keys = new Set([...Object.keys(a.blocks), ...Object.keys(b.blocks)])
  for (const k of keys) {
    l1 += Math.abs((a.blocks[k] ?? 0) / sumA - (b.blocks[k] ?? 0) / sumB)
  }
  const composicion = 1 - l1 / 2   // Bray-Curtis: 1 = misma mezcla, 0 = sin solape

  // Penalización por diferencia de volumen (mismas dims ≈ 1, muy distintas baja).
  const volA = a.w * a.h * a.l, volB = b.w * b.h * b.l
  const volRatio = Math.min(volA, volB) / Math.max(volA, volB || 1)
  return composicion * (0.5 + 0.5 * volRatio)
}
