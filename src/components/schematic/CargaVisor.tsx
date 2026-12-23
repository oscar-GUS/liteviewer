'use client'

// Pantalla de carga del visor 3D: una casita que se construye bloque a bloque con lo
// que lleva la carga. La comparten la ficha de MineLite (LitematicViewer) y el Lite
// Viewer (VisorLocal), que la dejan montada desde que piden el archivo hasta que se ve
// la build: así no se corta al pasar de una fase a otra.
import { useEffect, useRef, useState, type ReactNode } from 'react'

// Colores de cada bloque: cara de arriba, izquierda y derecha.
type Caras = [string, string, string]
const CESPED:  Caras = ['#7DB24A', '#7A5636', '#5F4229']
const CAMINO:  Caras = ['#B99B63', '#7A5636', '#5F4229']
const TABLAS:  Caras = ['#D2AC6C', '#BE9657', '#987442']
const TRONCO:  Caras = ['#8A6A3F', '#6E5230', '#553E24']
const TEJA:    Caras = ['#FF9A3D', '#F4811F', '#C4610F']
const PIEDRA:  Caras = ['#A3A3A8', '#85858B', '#69696F']
const HOJAS:   Caras = ['#5E9A3C', '#4B7F2F', '#3A6524']
const PUERTA = '#5A3B1E', LUZ = '#FFD873'

// En orden de obra: por capas de abajo arriba y, en cada una, de atrás hacia delante. Es
// también el orden en que se pintan sin que uno tape al que tiene delante.
interface Bloque { x: number; y: number; z: number; c: Caras }
const BLOQUES: Bloque[] = (() => {
  const b: Bloque[] = []
  const pon = (x: number, y: number, z: number, c: Caras) => { b.push({ x, y, z, c }) }
  for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) pon(x, y, 0, x === 2 && y === 4 ? CAMINO : CESPED)
  for (let z = 1; z < 3; z++) for (let x = 1; x < 4; x++) for (let y = 1; y < 4; y++) {
    if (x === 2 && y === 2) continue
    const esquina = x !== 2 && y !== 2
    const [t, i, d] = esquina ? TRONCO : TABLAS
    // La puerta mira a la izquierda y la ventana a la derecha.
    pon(x, y, z, [t, x === 2 && y === 3 ? PUERTA : i, x === 3 && y === 2 && z === 2 ? LUZ : d])
  }
  for (let x = 1; x < 4; x++) for (let y = 1; y < 4; y++) pon(x, y, 3, TEJA)
  pon(2, 2, 4, TEJA); pon(1, 2, 4, TEJA); pon(3, 2, 4, TEJA)
  pon(1, 1, 4, PIEDRA); pon(1, 1, 5, PIEDRA)
  pon(4, 0, 1, TRONCO); pon(4, 0, 2, TRONCO); pon(4, 0, 3, HOJAS); pon(4, 0, 4, HOJAS)
  pon(4, 1, 3, HOJAS); pon(3, 0, 3, HOJAS)
  return b.sort((p, q) => p.z - q.z || p.x + p.y - q.x - q.y || p.x - q.x)
})()

// Proyección isométrica: medio ancho, medio alto y altura de un bloque.
const A = 16, B = 8, H = 17
const pt = (x: number, y: number, z: number) => `${(x - y) * A},${(x + y) * B - z * H}`
const DIBUJO = BLOQUES.map(({ x, y, z, c }) => ({
  c,
  arriba: [pt(x, y, z + 1), pt(x + 1, y, z + 1), pt(x + 1, y + 1, z + 1), pt(x, y + 1, z + 1)].join(' '),
  izq: [pt(x, y + 1, z + 1), pt(x + 1, y + 1, z + 1), pt(x + 1, y + 1, z), pt(x, y + 1, z)].join(' '),
  der: [pt(x + 1, y, z + 1), pt(x + 1, y + 1, z + 1), pt(x + 1, y + 1, z), pt(x + 1, y, z)].join(' '),
  // La franja de césped que cuelga por los lados de la tierra.
  flecoIzq: c === CESPED ? [pt(x, y + 1, 1), pt(x + 1, y + 1, 1), pt(x + 1, y + 1, 0.72), pt(x, y + 1, 0.72)].join(' ') : null,
  flecoDer: c === CESPED ? [pt(x + 1, y, 1), pt(x + 1, y + 1, 1), pt(x + 1, y + 1, 0.72), pt(x + 1, y, 0.72)].join(' ') : null,
}))
// El solar: la cuadrícula del suelo, que se ve antes de poner nada.
const SOLAR = Array.from({ length: 6 }, (_, i) => `M${pt(i, 0, 0)}L${pt(i, 5, 0)}M${pt(0, i, 0)}L${pt(5, i, 0)}`).join('')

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

  if (fase === 'fuera') return null
  const puestos = Math.round(visto / 1000 * DIBUJO.length), pct = Math.floor(visto / 10)
  return (
    <div className={`absolute inset-0 z-10 flex flex-col items-center justify-center overflow-hidden px-4 text-center ${fase === 'fundido' ? 'pointer-events-none' : ''}`}
      style={{ background: 'radial-gradient(circle at 50% 42%, #221A14 0%, #131214 42%, #0D0D0F 72%)',
               opacity: fase === 'fundido' ? 0 : 1, transition: `opacity ${FUNDIDO_MS}ms ease-out` }}>
      <svg viewBox="-90 -92 180 178" aria-hidden="true" className="shrink min-h-0 w-auto" style={{ height: 'min(52%, 230px)' }}>
        <path d={SOLAR} stroke="#F4811F" strokeOpacity=".28" strokeWidth=".8" fill="none" />
        {DIBUJO.map((d, i) => (
          <g key={i} className="motion-reduce:!transform-none"
            style={{ opacity: i < puestos ? 1 : 0, transform: i < puestos ? 'none' : 'translateY(-26px)',
                     transition: 'transform 360ms cubic-bezier(.3,1.5,.5,1), opacity 140ms linear' }}>
            <polygon points={d.arriba} fill={d.c[0]} stroke={d.c[0]} strokeWidth=".4" />
            <polygon points={d.izq} fill={d.c[1]} stroke={d.c[1]} strokeWidth=".4" />
            <polygon points={d.der} fill={d.c[2]} stroke={d.c[2]} strokeWidth=".4" />
            {d.flecoIzq && <polygon points={d.flecoIzq} fill="#69993D" />}
            {d.flecoDer && <polygon points={d.flecoDer} fill="#547D30" />}
          </g>
        ))}
      </svg>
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
