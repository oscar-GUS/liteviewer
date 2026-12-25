'use client'

// Pantalla de carga del visor 3D: una casita de Minecraft que se construye bloque a bloque con lo
// que lleva la carga. La comparten la ficha de MineLite (LitematicViewer) y el Lite
// Viewer (VisorLocal), que la dejan montada desde que piden el archivo hasta que se ve
// la build: así no se corta al pasar de una fase a otra.
import { useEffect, useRef, useState, type ReactNode } from 'react'

// Las texturas de Minecraft que usa la casita, en una tira de 16×16. Van aquí dentro para
// que se vean desde el primer momento: el atlas del visor pesa 550 KB y llega después. Son
// recortes de public/atlas.png, con el verde de llanura ya puesto y las hojas opacas.
const TIRA = 'data:image/png;base64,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'
const [CESPED, CESPED_LADO, CAMINO, CAMINO_LADO, TABLAS, TRONCO, TRONCO_TOPE, HOJAS, ACACIA, LADRILLO, PUERTA_ALTA, PUERTA_BAJA, CRISTAL] = Array(13).keys()

// Cada bloque es una o dos cajas (x0, y0, z0, x1, y1, z1, de 0 a 1), como en el juego, con
// las texturas de arriba, del lado izquierdo y del derecho.
type Caja = [number, number, number, number, number, number]
interface Tipo { cajas: Caja[]; caras: [number, number, number]; hueco?: boolean }
const cubo = (arriba: number, izq = arriba, der = izq): Tipo => ({ cajas: [[0, 0, 0, 1, 1, 1]], caras: [arriba, izq, der] })
const forma = (cajas: Caja[], arriba: number, lado = arriba): Tipo => ({ cajas, caras: [arriba, lado, lado], hueco: true })
const puerta = (lado: number) => forma([[0, 13 / 16, 0, 1, 1, 1]], TABLAS, lado)
const MITAD: Caja = [0, 0, 0, 1, 1, 0.5]

// En orden de obra: por capas de abajo arriba y, en cada una, de atrás hacia delante. Es
// también el orden en que se pintan sin que uno tape al que tiene delante.
interface Bloque { x: number; y: number; z: number; t: Tipo }
const BLOQUES: Bloque[] = (() => {
  const b: Bloque[] = []
  const pon = (x: number, y: number, z: number, t: Tipo) => { b.push({ x, y, z, t }) }
  const cesped = cubo(CESPED, CESPED_LADO), camino = forma([[0, 0, 0, 1, 1, 15 / 16]], CAMINO, CAMINO_LADO)
  const tablas = cubo(TABLAS), tronco = cubo(TRONCO_TOPE, TRONCO), ladrillo = cubo(LADRILLO)
  const hojas = cubo(HOJAS), cristal: Tipo = { ...cubo(CRISTAL), hueco: true }
  for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) pon(x, y, 0, x === 2 && y === 4 ? camino : cesped)
  for (let z = 1; z < 3; z++) for (let x = 1; x < 4; x++) for (let y = 1; y < 4; y++) {
    if (x === 2 && y === 2) continue
    // La puerta mira a la izquierda y la ventana a la derecha.
    pon(x, y, z, x !== 2 && y !== 2 ? tronco : x === 2 && y === 3 ? puerta(z === 1 ? PUERTA_BAJA : PUERTA_ALTA)
      : x === 3 && z === 2 ? cristal : tablas)
  }
  // El tejado: escaleras a los dos lados y losas en lo alto.
  for (let x = 1; x < 4; x++) {
    if (x > 1) pon(x, 1, 3, forma([MITAD, [0, 0.5, 0.5, 1, 1, 1]], ACACIA))
    pon(x, 2, 3, tablas)
    pon(x, 3, 3, forma([MITAD, [0, 0, 0.5, 1, 0.5, 1]], ACACIA))
    pon(x, 2, 4, forma([MITAD], ACACIA))
  }
  for (let z = 3; z < 6; z++) pon(1, 1, z, ladrillo)
  pon(4, 0, 1, tronco); pon(4, 0, 2, tronco)
  pon(4, 0, 3, hojas); pon(4, 0, 4, hojas); pon(4, 1, 3, hojas); pon(3, 0, 3, hojas)
  return b.sort((p, q) => p.z - q.z || p.x + p.y - q.x - q.y || p.x - q.x)
})()

// De cada bloque, los que le tapan del todo la cara de arriba, la izquierda y la derecha.
const TAPAN = BLOQUES.map(({ x, y, z }) => [[x, y, z + 1], [x, y + 1, z], [x + 1, y, z]]
  .map(([a, b, c]) => BLOQUES.findIndex((o) => o.x === a && o.y === b && o.z === c && !o.t.hueco)))

// Proyección isométrica: medio ancho, medio alto y altura de un bloque.
const A = 16, B = 8, H = 19.6
// Lo que se ve del dibujo, con sitio arriba para los bloques que caen.
const VISTA = { x: -84, y: -112, w: 168, h: 196 }
const CAIDA = 26, CAIDA_MS = 300, APARECE_MS = 140
// Cada cara se pinta un pelo más grande: si no, entre dos seguidas asoma lo de detrás.
const SOLAPE = 0.35 / 16
// La luz de cada cara en Minecraft: arriba, izquierda y derecha.
const LUZ = [1, 0.8, 0.6]

/** La tira con la luz de cada cara. */
function tiras(img: HTMLImageElement): HTMLCanvasElement[] {
  return LUZ.map((luz) => {
    const c = document.createElement('canvas')
    c.width = img.width; c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    g.globalCompositeOperation = 'source-atop'
    g.fillStyle = `rgba(0,0,0,${1 - luz})`
    g.fillRect(0, 0, c.width, c.height)
    return c
  })
}

/** Pinta la obra. `desde`: cuándo se puso cada bloque (Infinity, aún no). Devuelve si algo se mueve. */
function pintar(g: CanvasRenderingContext2D, tex: HTMLCanvasElement[] | null, desde: number[], ahora: number, quieto: boolean): boolean {
  const k = g.canvas.height / VISTA.h
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, g.canvas.width, g.canvas.height)
  g.imageSmoothingEnabled = false
  const va = desde.map((t) => (t === Infinity ? -1 : quieto ? 1 : Math.min(1, Math.max(0, (ahora - t) / CAIDA_MS))))
  // El solar: la cuadrícula de lo que aún no tiene suelo.
  g.setTransform(k, 0, 0, k, -VISTA.x * k, -VISTA.y * k)
  g.strokeStyle = 'rgba(244,129,31,.28)'; g.lineWidth = 0.8
  g.beginPath()
  BLOQUES.forEach(({ x, y, z }, i) => {
    if (z || va[i] === 1) return
    g.moveTo((x - y) * A, (x + y) * B); g.lineTo((x + 1 - y) * A, (x + 1 + y) * B)
    g.lineTo((x - y) * A, (x + y + 2) * B); g.lineTo((x - y - 1) * A, (x + y + 1) * B); g.closePath()
  })
  g.stroke()
  if (!tex) return true
  let mueve = false
  BLOQUES.forEach(({ x, y, z, t }, i) => {
    const p = va[i]
    if (p < 0) return
    if (p < 1) mueve = true
    const sube = CAIDA * (1 - p * p)   // cae cada vez más deprisa
    g.globalAlpha = quieto ? 1 : Math.min(1, (ahora - desde[i]) / APARECE_MS)
    for (const [x0, y0, z0, x1, y1, z1] of t.cajas) for (let c = 0; c < 3; c++) {
      const o = TAPAN[i][c]
      if (o >= 0 && p === 1 && va[o] === 1) continue
      // De la textura, el trozo que ocupa la caja; y en la pantalla, su esquina y hacia dónde van u y v.
      const [u0, v0, u1, v1] = c === 0 ? [x0, y0, x1, y1] : c === 1 ? [x0, 1 - z1, x1, 1 - z0] : [1 - y1, 1 - z1, 1 - y0, 1 - z0]
      const [ox, oy, oz] = c === 0 ? [x, y, z + z1] : c === 1 ? [x, y + y1, z + 1] : [x + x1, y + 1, z + 1]
      const [ux, uy, vx, vy] = c === 0 ? [A, B, -A, B] : c === 1 ? [A, B, 0, H] : [A, -B, 0, H]
      g.setTransform(ux * k, uy * k, vx * k, vy * k, ((ox - oy) * A - VISTA.x) * k, ((ox + oy) * B - oz * H - sube - VISTA.y) * k)
      g.drawImage(tex[c], (t.caras[c] + u0) * 16, v0 * 16, (u1 - u0) * 16, (v1 - v0) * 16,
        u0 - SOLAPE, v0 - SOLAPE, u1 - u0 + 2 * SOLAPE, v1 - v0 + 2 * SOLAPE)
    }
  })
  g.globalAlpha = 1
  return mueve
}

const FUNDIDO_MS = 380

interface Props {
  /** Lo que va hecho, de 0 a 1. Puede quedarse quieto: el dibujo sigue avanzando algo. */
  progreso: number
  /** La fase en la que está. */
  texto: string
  titulo?: string
  /** Ya se ve la build: acaba la casita, se funde y desaparece. */
  fin?: boolean
  /** Debajo de la barra (el botón de cancelar). */
  children?: ReactNode
}

export function CargaVisor({ progreso, texto, titulo, fin = false, children }: Props) {
  const [visto, setVisto] = useState(0)         // en milésimas, lo que enseña el dibujo
  const [fase, setFase] = useState<'carga' | 'fundido' | 'fuera'>('carga')
  const meta = useRef({ progreso, fin })
  meta.current = { progreso, fin }
  const lienzo = useRef<HTMLCanvasElement>(null), hecho = useRef(0)   // de 0 a 1, lo mismo que `visto`

  // El dibujo va por detrás de lo real, sin saltos, y nunca hacia atrás. Mientras no llega
  // nada nuevo (la descarga, antes del primer dato) sigue un poco, cada vez más despacio.
  useEffect(() => {
    if (fase !== 'carga') return
    let id = 0, v = 0, antes = performance.now()
    const paso = (t: number) => {
      const dt = Math.min(100, t - antes); antes = t
      const { progreso: p, fin: f } = meta.current
      const hasta = f ? 1 : Math.min(0.97, p + 0.06)
      v = Math.max(v, v + (hasta - v) * (1 - Math.exp(-dt / (f ? 70 : v < p ? 160 : 1400))))
      hecho.current = f && v > 0.995 ? 1 : v
      if (f && v > 0.995) { setVisto(1000); setFase('fundido'); return }
      setVisto(Math.round(v * 200) * 5)
      id = requestAnimationFrame(paso)
    }
    id = requestAnimationFrame(paso)
    return () => cancelAnimationFrame(id)
  }, [fase])

  useEffect(() => {
    if (fase !== 'fundido') return
    const id = setTimeout(() => setFase('fuera'), FUNDIDO_MS)
    return () => clearTimeout(id)
  }, [fase])

  // La obra, que sigue hasta posar el último bloque aunque ya se esté fundiendo.
  useEffect(() => {
    const c = lienzo.current, g = c?.getContext('2d')
    if (!c || !g) return
    const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches
    const desde: number[] = BLOQUES.map(() => Infinity)
    let id = 0, puestos = 0, sucio = true, tex: HTMLCanvasElement[] | null = null
    const img = new Image()
    img.onload = () => { tex = tiras(img); sucio = true }
    img.src = TIRA
    const paso = (t: number) => {
      id = requestAnimationFrame(paso)
      // Al doble de los píxeles de la pantalla: así las texturas inclinadas no salen dentadas.
      const alto = Math.min(1200, Math.round(c.clientHeight * devicePixelRatio * 2))
      if (alto && c.height !== alto) { c.height = alto; c.width = Math.round(alto * VISTA.w / VISTA.h); sucio = true }
      for (const n = Math.round(hecho.current * BLOQUES.length); puestos < n; sucio = true) desde[puestos++] = t
      if (sucio && alto) sucio = pintar(g, tex, desde, t, quieto)
    }
    id = requestAnimationFrame(paso)
    return () => { cancelAnimationFrame(id); img.onload = null }
  }, [])

  if (fase === 'fuera') return null
  const pct = Math.floor(visto / 10)
  return (
    <div className={`absolute inset-0 z-10 flex flex-col items-center justify-center overflow-hidden px-4 text-center ${fase === 'fundido' ? 'pointer-events-none' : ''}`}
      style={{ background: 'radial-gradient(circle at 50% 42%, #221A14 0%, #131214 42%, #0D0D0F 72%)',
               opacity: fase === 'fundido' ? 0 : 1, transition: `opacity ${FUNDIDO_MS}ms ease-out` }}>
      <canvas ref={lienzo} width={VISTA.w} height={VISTA.h} aria-hidden="true" className="shrink min-h-0 w-auto"
        style={{ height: 'min(56%, 270px)', aspectRatio: `${VISTA.w} / ${VISTA.h}` }} />
      {titulo && <p className="mt-3 max-w-full truncate text-sm font-semibold text-[#F5F5F0]">{titulo}</p>}
      <div className={`${titulo ? 'mt-1' : 'mt-3'} flex items-baseline justify-between gap-3 text-xs`} style={{ width: 'min(240px, 80%)' }}>
        <span role="status" className="truncate text-[#A1A1AA]">{texto}</span>
        <span className="tabular-nums font-semibold text-[#F4811F]" aria-hidden="true">{pct} %</span>
      </div>
      <div role="progressbar" aria-label={texto} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        className="mt-2 h-1.5 shrink-0 overflow-hidden rounded-full bg-[#26262A]" style={{ width: 'min(240px, 80%)' }}>
        <div className="h-full rounded-full" style={{ width: `${visto / 10}%`, background: 'linear-gradient(90deg, #D9711A, #FF9A3D)' }} />
      </div>
      {children}
    </div>
  )
}
