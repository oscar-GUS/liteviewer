// Texto de los carteles tal como lo pinta el juego (26.4.1): la misma fuente de
// píxeles, los mismos anchos, el corte de línea, los colores del tinte y el borde de
// la tinta brillante. Los números salen de StandingSignRenderer, HangingSignRenderer
// y AbstractSignRenderer. La fuente la genera tools/build-font.mjs.
//
// Sin three.js a propósito: los parsers corren en un worker y solo quieren el NBT.

import type { NbtCompound, NbtValue } from './nbt'

/** Trozo de texto con un mismo estilo. `c` es un color 0xRRGGBB. */
export interface SignRun { t: string; c?: number; b?: boolean; i?: boolean; u?: boolean; s?: boolean; o?: boolean }
/** Una cara del cartel: hasta 4 líneas, el tinte y si lleva saco de tinta brillante. */
export interface SignSide { lines: SignRun[][]; color: string; glow: boolean }

type Estilo = Omit<SignRun, 't'>

const COLORES: Record<string, number> = {
  black: 0x000000, dark_blue: 0x0000aa, dark_green: 0x00aa00, dark_aqua: 0x00aaaa,
  dark_red: 0xaa0000, dark_purple: 0xaa00aa, gold: 0xffaa00, gray: 0xaaaaaa,
  dark_gray: 0x555555, blue: 0x5555ff, green: 0x55ff55, aqua: 0x55ffff,
  red: 0xff5555, light_purple: 0xff55ff, yellow: 0xffff55, white: 0xffffff,
}
const CODIGOS = Object.values(COLORES)   // §0 … §f, en el mismo orden

// Color del texto con tinta brillante; sin ella, el mismo al 40 %.
const TINTES: Record<string, number> = {
  white: 0xffffff, orange: 0xff681f, magenta: 0xff00ff, light_blue: 0x9ac0cd,
  yellow: 0xffff00, lime: 0xbfff00, pink: 0xff69b4, gray: 0x808080,
  light_gray: 0xd3d3d3, cyan: 0x00ffff, purple: 0xa020f0, blue: 0x0000ff,
  brown: 0x8b4513, green: 0x00ff00, red: 0xff0000, black: 0x000000,
}
const BORDE_NEGRO = 0xf0ebcc
const al40 = (c: number) =>
  (Math.trunc((c >> 16) * 0.4) << 16) | (Math.trunc(((c >> 8) & 255) * 0.4) << 8) | Math.trunc((c & 255) * 0.4)

// ── Del NBT a trozos ─────────────────────────────────────────────────────────

const si = (v: unknown): boolean | undefined => v === undefined ? undefined : v === true || v === 1 || v === 'true'

function color(v: unknown): number | undefined {
  if (typeof v !== 'string') return undefined
  if (v[0] === '#') { const n = parseInt(v.slice(1), 16); return Number.isFinite(n) ? n : undefined }
  return COLORES[v.replace('minecraft:', '')]
}

/** Texto con códigos § dentro (los carteles viejos los llevan). */
function conCodigos(t: string, base: Estilo, out: SignRun[]): void {
  let e = base, ini = 0
  const cerrar = (fin: number) => { if (fin > ini) out.push({ ...e, t: t.slice(ini, fin) }) }
  for (let k = t.indexOf('§'); k !== -1 && k + 1 < t.length; k = t.indexOf('§', k + 2)) {
    cerrar(k)
    ini = k + 2
    const c = t[k + 1].toLowerCase(), n = '0123456789abcdef'.indexOf(c)
    if (n !== -1) e = { c: CODIGOS[n] }
    else if (c === 'r') e = base
    else if (c === 'l') e = { ...e, b: true }
    else if (c === 'o') e = { ...e, i: true }
    else if (c === 'n') e = { ...e, u: true }
    else if (c === 'm') e = { ...e, s: true }
    else if (c === 'k') e = { ...e, o: true }
  }
  cerrar(t.length)
}

function componente(j: unknown, padre: Estilo, out: SignRun[]): void {
  if (typeof j === 'string') return conCodigos(j, padre, out)
  if (typeof j === 'number' || typeof j === 'boolean') return conCodigos(String(j), padre, out)
  if (Array.isArray(j)) {
    // El primero de la lista manda: los demás heredan su estilo.
    if (!j.length) return
    componente(j[0], padre, out)
    const e = estiloDe(j[0], padre)
    for (const h of j.slice(1)) componente(h, e, out)
    return
  }
  if (!j || typeof j !== 'object') return
  const o = j as Record<string, unknown>
  // En una lista NBT de tipos mezclados, los que no son compound van envueltos en ''.
  if ('' in o) return componente(o[''], padre, out)
  const e = estiloDe(o, padre)
  const t = o.text ?? o.fallback ?? o.translate ?? o.keybind
  if (t !== undefined) conCodigos(String(t), e, out)
  if (Array.isArray(o.extra)) for (const h of o.extra) componente(h, e, out)
}

function estiloDe(j: unknown, padre: Estilo): Estilo {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return padre
  const o = j as Record<string, unknown>
  return {
    c: color(o.color) ?? padre.c, b: si(o.bold) ?? padre.b, i: si(o.italic) ?? padre.i,
    u: si(o.underlined) ?? padre.u, s: si(o.strikethrough) ?? padre.s, o: si(o.obfuscated) ?? padre.o,
  }
}

/** Una línea: componente NBT (1.21.5+), componente en JSON o texto a pelo. */
function linea(v: NbtValue | undefined): SignRun[] {
  const out: SignRun[] = []
  if (typeof v === 'string') {
    const t = v.trim()
    if (t[0] === '{' || t[0] === '[' || t[0] === '"') {
      try { componente(JSON.parse(t), {}, out); return out } catch { /* texto a pelo */ }
    }
    if (t !== 'null') conCodigos(v, {}, out)
  } else componente(v, {}, out)
  return out
}

function cara(msgs: (NbtValue | undefined)[], tinte: unknown, glow: unknown): SignSide | null {
  const lines = msgs.slice(0, 4).map(linea)
  while (lines.length && !lines[lines.length - 1].some((r) => r.t)) lines.pop()
  if (!lines.length) return null
  return { lines, color: typeof tinte === 'string' ? tinte : 'black', glow: si(glow) === true }
}

const esCompound = (v: unknown): v is NbtCompound => !!v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v)

function lado(v: NbtValue | undefined): SignSide | null {
  if (!esCompound(v) || !Array.isArray(v.messages)) return null
  return cara(v.messages as NbtValue[], v.color, v.has_glowing_text)
}

/** Las dos caras de un cartel (1.20+ front_text/back_text o los Text1..4 de antes). */
export function readSignSides(te: NbtCompound): { front: SignSide | null; back: SignSide | null } {
  return {
    front: lado(te.front_text) ?? cara([te.Text1, te.Text2, te.Text3, te.Text4], te.Color, te.GlowingText),
    back: lado(te.back_text),
  }
}

export const plainLines = (s: SignSide | null): string[] => s ? s.lines.map((l) => l.map((r) => r.t).join('')) : []

// ── Fuente ───────────────────────────────────────────────────────────────────

/** public/fuente.json: rejillas de fuente.png de arriba abajo, en orden de prioridad. */
export interface FuenteMeta {
  v: string
  rejillas: { y: number; w: number; h: number; ascent: number; filas: string[]; anchos: string[] }[]
}
interface Glifo { x: number; y: number; w: number; h: number; ascent: number; avance: number; bits: Uint8Array; paso: number; k: number }

export class Fuente {
  private glifos = new Map<string, Glifo>()
  private porAncho = new Map<number, Glifo[]>()

  /** `alfa`: un byte por píxel de fuente.png, `ancho` por fila. */
  constructor(meta: FuenteMeta, alfa: Uint8Array, ancho: number) {
    for (const r of meta.rejillas) r.filas.forEach((fila, f) => [...fila].forEach((ch, c) => {
      if (ch === '\0' || ch === ' ' || this.glifos.has(ch)) return
      const g = {
        x: c * r.w, y: r.y + f * r.h, w: r.w, h: r.h, ascent: r.ascent,
        avance: parseInt(r.anchos[f][c], 36) + 1, bits: alfa, paso: ancho, k: 1,
      }
      this.glifos.set(ch, g)
      if (ch > ' ' && ch < '\x7f') this.porAncho.set(g.avance, [...this.porAncho.get(g.avance) ?? [], g])
    }))
  }

  /** null = hueco (espacio). */
  glifo(ch: string): Glifo | null {
    if (ch === ' ') return null
    return this.glifos.get(ch) ?? this.deRepuesto(ch)
  }

  /** §k: en el juego baila; aquí, un carácter cualquiera del mismo ancho, siempre el mismo. */
  revuelto(g: Glifo, n: number): Glifo {
    const l = this.porAncho.get(g.avance)
    return l ? l[(n * 7 + g.x + g.y) % l.length] : g
  }

  // Lo que no está en la fuente de píxeles (chino, emojis…) el juego lo saca de
  // Unifont, que pesa megas: se dibuja con la del sistema a su mismo tamaño.
  private deRepuesto(ch: string): Glifo {
    const k = FINO, w = 12, h = 12
    const cv = document.createElement('canvas')
    cv.width = w * k; cv.height = h * k
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    ctx.font = `${8 * k}px sans-serif`
    ctx.textBaseline = 'alphabetic'
    const m = Math.min(w - 1, ctx.measureText(ch).width / k)
    ctx.fillText(ch, 0, 9 * k)
    const px = ctx.getImageData(0, 0, w * k, h * k).data
    const bits = new Uint8Array(w * k * h * k)
    for (let i = 0; i < bits.length; i++) bits[i] = px[i * 4 + 3]
    const g = { x: 0, y: 0, w, h, ascent: 9, avance: Math.ceil(m) + 1, bits, paso: w * k, k }
    this.glifos.set(ch, g)
    return g
  }
}

// ── Pintado ──────────────────────────────────────────────────────────────────

/** Hueco de una cara en la página, en píxeles de la fuente: 90 de ancho máximo y 4
 *  líneas de 10, más sitio para tildes, borde y cursiva (y para los mipmaps). */
export const SIGN_W = 100, SIGN_H = 52
/** Texturas más finas para lo que no cae en la rejilla de píxeles: cursiva, tachado… */
export const FINO = 4

export interface MedidasCartel { ancho: number; linea: number; escala: number }
export const CARTEL: MedidasCartel = { ancho: 90, linea: 10, escala: 1 / 96 }
export const COLGANTE: MedidasCartel = { ancho: 60, linea: 9, escala: 0.9 / 64 }

interface Letra { g: Glifo | null; avance: number; r: SignRun }

/** Lo que cabe en la línea. El juego parte el texto y solo enseña el primer trozo. */
function encajar(runs: SignRun[], f: Fuente, max: number): Letra[] {
  const l: Letra[] = []
  let w = 0, espacio = -1
  for (const r of runs) for (const ch of r.t) {
    if (ch === '\n') return l
    let g = f.glifo(ch)
    if (g && r.o) g = f.revuelto(g, l.length)
    const avance = (g ? g.avance : 4) + (r.b ? 1 : 0)
    if (ch === ' ') espacio = l.length
    w += avance
    if (l.length && w > max) return l.slice(0, espacio === -1 ? l.length : espacio)
    l.push({ g, avance, r })
  }
  return l
}

/** Si la cara necesita la textura fina (todo lo demás cae justo en la rejilla). */
export function necesitaFino(s: SignSide, f: Fuente): boolean {
  return s.lines.some((l) => l.some((r) => r.i || r.s || [...r.t].some((ch) => (f.glifo(ch)?.k ?? 1) > 1)))
}

/** Pinta la cara en `px` (RGBA, `ancho` píxeles por fila) desde (x0, y0), a `k` píxeles por píxel de fuente. */
export function paintSign(px: Uint8Array, ancho: number, x0: number, y0: number, k: number, s: SignSide, m: MedidasCartel, f: Fuente): void {
  const vivo = TINTES[s.color] ?? 0, oscuro = al40(vivo)
  const base = s.glow ? vivo : oscuro
  const borde = s.color === 'black' ? BORDE_NEGRO : oscuro
  const W = SIGN_W * k, H = SIGN_H * k

  // Lo transparente lleva ya el color de alrededor: si no, de lejos el mipmap
  // mezcla el texto con negro.
  const fondo = s.glow ? borde : base
  for (let y = 0; y < H; y++) for (let x = 0, i = ((y0 + y) * ancho + x0) * 4; x < W; x++, i += 4) {
    px[i] = fondo >> 16; px[i + 1] = (fondo >> 8) & 255; px[i + 2] = fondo & 255; px[i + 3] = 0
  }
  const punto = (x: number, y: number, c: number, a: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H || a === 0) return
    const i = ((y0 + y) * ancho + x0 + x) * 4
    if (a < px[i + 3]) return
    px[i] = c >> 16; px[i + 1] = (c >> 8) & 255; px[i + 2] = c & 255; px[i + 3] = a
  }
  const letra = (g: Glifo, x: number, y: number, c: number, cursiva: boolean) => {
    const alto = g.h * k, largo = g.w * k
    for (let v = 0; v < alto; v++) {
      const dy = v + (7 - g.ascent) * k
      const sesgo = cursiva ? Math.round(k - dy / 4) : 0
      const fila = (g.y + Math.floor(v * g.k / k)) * g.paso
      for (let u = 0; u < largo; u++) {
        punto(x + u + sesgo, y + dy, c, g.bits[fila + g.x + Math.floor(u * g.k / k)])
      }
    }
  }
  const raya = (x: number, y: number, w: number, c: number) => {
    for (let v = 0; v < k; v++) for (let u = 0; u < w; u++) punto(x + u, y + v, c, 255)
  }

  const filas = s.lines.map((runs) => encajar(runs, f, m.ancho))
  const linea = (fila: Letra[], n: number, cada: (l: Letra, x: number, y: number) => void) => {
    const w = fila.reduce((a, l) => a + l.avance, 0)
    let x = SIGN_W / 2 - Math.trunc(w / 2)
    const y = SIGN_H / 2 - m.linea * 2 + n * m.linea
    for (const l of fila) { cada(l, x * k, y * k); x += l.avance }
  }
  if (s.glow) filas.forEach((fila, n) => linea(fila, n, (l, x, y) => {
    if (!l.g) return
    for (let dx = -k; dx <= k; dx += k) for (let dy = -k; dy <= k; dy += k) {
      if (!dx && !dy) continue
      letra(l.g, x + dx, y + dy, borde, !!l.r.i)
      if (l.r.b) letra(l.g, x + dx + k, y + dy, borde, !!l.r.i)
    }
  }))
  filas.forEach((fila, n) => linea(fila, n, (l, x, y) => {
    const c = l.r.c ?? base
    if (l.g) {
      letra(l.g, x, y, c, !!l.r.i)
      if (l.r.b) letra(l.g, x + k, y, c, !!l.r.i)
    }
    const w = l.avance * k
    if (l.r.s) raya(x - k, y + Math.round(3.5 * k), w + k, c)
    if (l.r.u) raya(x - k, y + 8 * k, w + k, c)
  }))
}

// ── Dónde va cada cara ───────────────────────────────────────────────────────

const GRADOS: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 }

/** Centro del texto dentro del bloque (0..1) y giro en Y (radianes) hacia donde mira. */
export function signPlane(name: string, props: Record<string, string> | undefined, detras: boolean): { x: number; y: number; z: number; rot: number; m: MedidasCartel } {
  const colgante = name.includes('hanging'), pared = name.includes('wall')
  const yaw = (pared ? GRADOS[props?.facing ?? 'south'] ?? 0 : (parseInt(props?.rotation ?? '0', 10) || 0) * 22.5) * Math.PI / 180
  const dx = -Math.sin(yaw), dz = Math.cos(yaw)
  const y = colgante ? 0.9375 - 0.3125 - 0.32 : (pared ? 0.5 - 0.3125 : 0.5) + 1 / 3
  const tabla = pared && !colgante ? -0.4375 : 0
  const d = tabla + (colgante ? 0.073 : 0.14 / 3) * (detras ? -1 : 1)
  return { x: 0.5 + dx * d, y, z: 0.5 + dz * d, rot: -yaw + (detras ? Math.PI : 0), m: colgante ? COLGANTE : CARTEL }
}
