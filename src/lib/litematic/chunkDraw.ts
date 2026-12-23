// Dibujo directo de los trozos de una build gigante. Con miles de mallas, a three se le
// va el frame en el trabajo por objeto (ordenarlas, comparar atributos, uniforms), no en
// dibujar. Aquí hay una malla vacía por tipo de cara: three prepara con ella el material
// (programa, texturas, mezcla, planos de corte) y, justo después, `draw` dibuja todo lo
// que se ve de ese tipo, de dos formas:
// - Las mallas que se ven casi enteras, de un tirón: uno o dos dibujos cada una. Solo en
//   Firefox: Chrome y Edge comprueban cada dibujo, y con mil por frame van más lentos que
//   con todo en tandas.
// - De las demás, solo las secciones que no están tapadas, en tandas de hasta BATCH quads,
//   una por instancia, que dicen de qué malla son y por qué quad empiezan. Van todas en un
//   dibujo por página de datos. Cada quad cuesta el doble (hay que subir la lista en cada
//   frame y sobran huecos en las tandas), así que solo compensa si se quitan muchos.
//
// Los datos (quadPack.ts) no van en atributos sino en texturas de enteros: el vertex
// shader saca de ahí cada vértice con gl_VertexID. Los shaders son los de siempre con ese
// paso delante (pullPatch), y con las mallas normales, como la tapa del corte, siguen
// leyendo los atributos.

import * as THREE from 'three'
import { PACK_STEPS } from './buildMesh'
import { QuadBuffers, BOX_STEPS, HEAD, SECTION, SEC_Y, SEC_Z, QUAD_GROUPS } from './quadPack'
import { Occlusion, Ranges } from './occlusion'

const STEP = 1 / PACK_STEPS
// Páginas de datos: 2048 x 1024 texels de 8 bytes (16 MB), más altas si un trozo no cabe.
const PAGE_BITS = 11, PAGE_W = 1 << PAGE_BITS, PAGE_H = 1024
// Quads por tanda. En cada sección hay unos 200 mirando a cada lado.
const BATCH = 32
// Lo que cuesta dibujar una malla de un tirón, en quads: cada dibujo aparte y cada quad que
// se dibujaría en tandas. Medido en Firefox (que no tiene WEBGL_multi_draw) con una RTX 4060.
const RUN_COST = 3000, BATCH_COST = 2
const QUAD_MS = 7e-7
// Desde aquí, lo translúcido se ordena por mallas y no por secciones.
const FAR_BLEND = 64
// Quads por dibujo de un tirón: los que caben con índices de 16 bits.
const RUN = 16384

interface Page { tex: WebGLTexture; space: Ranges; near: number; rank: number }

/** Dónde están en la GPU los datos de una malla, y qué capas suyas se enseñan. */
export interface RawGeo {
  page: Page
  start: number
  len: number
  /** Texel de su cabecera en la página, y el de su primer quad desde ella. */
  head: number
  quad: number
  quads: number
  origin: [number, number, number]
  /** Índice en Occlusion de su primera sección, y cuántas son. */
  first: number
  count: number
  /** Dónde están sus celdas en ChunkDraw.heads, y cuántas. */
  cells: number
  rows: number
  /** Primera celda de cada grupo, y al final la de más. */
  groups: number[]
  height: number
  layers: [number, number]
  /** Caja en el mundo. */
  box: number[]
  /** Por dónde va en el orden de dibujo. */
  key: number
  whole: boolean
  /** Las tandas de la última vez, y con qué se hicieron (0 = no valen). */
  kept: Float32Array | null
  keptFor: number
  keptQuads: number
  /** Quads de las secciones sin tapar (-1 = hay que volver a contarlos). */
  vis: number
}

interface Locs { on: WebGLUniformLocation | null; run: WebGLUniformLocation | null; org: WebGLUniformLocation | null; inst: number }
interface GLState { bindTexture(type: number, tex: WebGLTexture | null, slot?: number): void; pixelStorei(name: number, v: number | boolean): void }

const _m = new THREE.Matrix4(), _f = new THREE.Frustum()

// Lo que ven las mallas normales: cdOn a cero (se leen los atributos) y una textura
// cualquiera del tipo que pide el shader.
const dummy = new THREE.DataTexture(new Uint32Array(2), 1, 1, THREE.RGIntegerFormat, THREE.UnsignedIntType)
dummy.internalFormat = 'RG32UI'
dummy.needsUpdate = true
const U_TEX = { value: dummy }, U_ON = { value: 0 }, U_RUN = { value: new THREE.Vector3() }, U_ORG = { value: new THREE.Vector3() }

/**
 * Hace que el vertex shader saque position, uv, color, palIdx y lit de los datos de
 * quadPack si se dibuja un trozo. Va detrás de los demás parches, que son los que
 * declaran palIdx y lit.
 */
export function pullPatch(sh: THREE.WebGLProgramParametersWithUniforms): void {
  sh.uniforms.cdTex = U_TEX
  sh.uniforms.cdOn = U_ON
  sh.uniforms.cdRun = U_RUN
  sh.uniforms.cdOrg = U_ORG
  const v = sh.vertexShader
  const pal = v.includes('attribute float palIdx'), lit = v.includes('attribute vec4 lit')
  sh.vertexShader = v.replace('void main() {', `
uniform highp usampler2D cdTex;
uniform highp int cdOn;   // 0: atributos; 1: tandas (cdInst); 2: de un tirón (cdRun)
uniform highp vec3 cdRun;
uniform highp vec3 cdOrg;   // de un tirón: el origen de la malla, para no leerlo en cada vértice
attribute vec3 cdInst;   // texel de la cabecera de la malla, cuántos quads quedan y texel del primero desde ella
vec3 cdPos;
vec2 cdUv;
#if defined( USE_COLOR_ALPHA )
vec4 cdCol;
#elif defined( USE_COLOR )
vec3 cdCol;
#endif
${pal ? 'float cdPal;' : ''}
${lit ? 'vec4 cdLit;' : ''}
uvec2 cdT(int i) { return texelFetch(cdTex, ivec2(i & ${PAGE_W - 1}, i >> ${PAGE_BITS}), 0).rg; }
uint cdT2(int i, int c) { uvec2 t = cdT(i + (c >> 1)); return (c & 1) == 0 ? t.x : t.y; }
vec4 cdBytes(uint v) { return vec4(uvec4(v, v >> 8, v >> 16, v >> 24) & 255u) / 255.0; }
void cdLee() {
  if (cdOn == 0) {
    cdPos = position;
    cdUv = uv;
#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
    cdCol = color;
#endif
    ${pal ? 'cdPal = palIdx;' : ''}
    ${lit ? 'cdLit = lit;' : ''}
    return;
  }
  vec3 k = cdOn == 2 ? cdRun : cdInst;
  int q = gl_VertexID >> 2, c = gl_VertexID & 3;
  if (q >= int(k.y)) {
    // De la tanda no se usan todos: los que sobran, en un punto.
    cdPos = vec3(0.0);
    cdUv = vec2(0.0);
#if defined( USE_COLOR_ALPHA )
    cdCol = vec4(0.0);
#elif defined( USE_COLOR )
    cdCol = vec3(0.0);
#endif
    ${pal ? 'cdPal = 0.0;' : ''}
    ${lit ? 'cdLit = lit;' : ''}
    return;
  }
  int h = int(k.x);
  q += int(k.z);
  vec3 org = cdOrg;
  if (cdOn == 1) {
    uvec2 h0 = cdT(h);
    org = vec3((ivec3(h0.x & 65535u, h0.x >> 16, h0.y) - 32768) * ${PACK_STEPS / 2});
  }
  uvec2 r = cdT(h + q);
  int f = h + ${HEAD} + 6 * int((r.y & 65535u) | (((r.x >> 21) & 31u) << 16));
  uvec2 p = cdT(f + c);
  ivec3 b = ivec3(uvec3(r.x, r.x >> 7, r.x >> 14) % 128u);
  cdPos = vec3(b * ${PACK_STEPS} + ivec3(p.x & 65535u, p.x >> 16, p.y & 65535u)) + org;
  uint t = cdT2(f + 4, c);
  cdUv = vec2(t & 65535u, t >> 16) / 65535.0;
#if defined( USE_COLOR_ALPHA )
  cdCol = cdBytes(cdT2(h - 2 - 2 * int((r.y >> 16) | ((r.x >> 26) << 16)), c));
#elif defined( USE_COLOR )
  cdCol = cdBytes(cdT2(h - 2 - 2 * int((r.y >> 16) | ((r.x >> 26) << 16)), c)).rgb;
#endif
  ${pal ? 'cdPal = float(p.y >> 16);' : ''}
  ${lit ? `cdLit = lit;
  uvec2 h1 = cdT(h + 1);
  if (h1.y > 0u) {
    q -= int(h1.x);
    cdLit = cdBytes(cdT2(h + int(cdT(h + 2).x) + 2 * int(cdT2(h + int(h1.y) + 2 * (q >> 2), q & 3)), c));
  }` : ''}
}
#define position cdPos
#define uv cdUv
#define color cdCol
#define palIdx cdPal
#define lit cdLit
void main() {
  cdLee();`)
}

/** Deja el material listo para pullPatch: actúa mientras tenga userData.pull. */
export function pullable<T extends THREE.Material>(m: T): T {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey
  m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); if (m.userData.pull) pullPatch(sh) }
  m.customProgramCacheKey = () => key.call(m) + (m.userData.pull ? '-cd' : '')
  return m
}

// Los grupos que pueden verse de lo que hay en una caja, un bit cada uno en el orden de
// GROUP_AXIS y GROUP_SIGN. `eye`: dónde está la cámara o, en ortográfica, hacia dónde queda.
function groupBits(persp: boolean, eye: number[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const x = eye[0], y = eye[1], z = eye[2]
  if (persp) return 1 | (y >= y0 ? 2 : 0) | (x >= x0 ? 4 : 0) | (z >= z0 ? 8 : 0) | (x <= x1 ? 16 : 0) | (z <= z1 ? 32 : 0) | (y <= y1 ? 64 : 0)
  return 1 | (y >= -1e-4 ? 2 : 0) | (x >= -1e-4 ? 4 : 0) | (z >= -1e-4 ? 8 : 0) | (x <= 1e-4 ? 16 : 0) | (z <= 1e-4 ? 32 : 0) | (y <= 1e-4 ? 64 : 0)
}

export class ChunkDraw {
  readonly proxies: THREE.Mesh[]
  /** Si se dibuja algo de un tirón (ver arriba): en Firefox. */
  readonly byRuns: boolean
  /** Las secciones, y cuáles están tapadas. */
  readonly occ: Occlusion
  /** Este frame no dibuja lo tapado. Fuera de él (fotos, sombras...), todo. */
  hide = false
  /** Quads dibujados desde la última vez que se puso a cero. */
  drawn = 0
  // Lo que ha costado el frame y lo que habría costado sin quitar nada, en quads.
  private cost = 0
  private full = 0
  private _waves = false
  private readonly lists: Set<THREE.Mesh>[]
  private readonly gl: WebGL2RenderingContext
  private readonly pages: Page[] = []
  private readonly locs = new WeakMap<WebGLProgram, Locs>()
  private readonly geo: THREE.BufferGeometry
  private readonly index: WebGLBuffer
  private runVao: WebGLVertexArrayObject | null
  private readonly inst: WebGLBuffer
  private readonly vaos = new Map<number, WebGLVertexArrayObject>()
  // Tres números por tanda, los de cdInst. En decimales: los enteros los convierte ANGLE
  // uno a uno en la CPU.
  private batch = new Float32Array(3 << 13)
  private n = 0                                    // tandas apuntadas en `batch`
  private readonly planes = new Float64Array(24)
  // Las celdas de todas las mallas (quadPack.ts), seguidas; y de cada sección, dónde está en
  // la malla (SEC_*) y cuántos quads tiene. En un sitio y no en cada malla: se recorren
  // miles por frame.
  private heads = new Uint32Array(1 << 14)
  private cellSec = new Uint16Array(1 << 14)
  private rows = new Uint32Array(SECTION << 14)
  private cellSpace = new Ranges(1 << 14)
  private secs = new Uint32Array(2 << 12)
  // De las secciones de la malla que se está mirando: qué grupos se ven (un bit cada uno),
  // y entre qué capas.
  private bits = new Uint8Array(256)
  private lows = new Uint8Array(256)
  private highs = new Uint8Array(256)
  private cellOf = new Int32Array(256 * QUAD_GROUPS)
  private readonly runs: number[] = []   // de un tirón: cabecera, primer quad y cuántos
  private readonly runOf: RawGeo[] = []  // y de qué malla
  private readonly order: number[] = []
  private readonly dist: number[] = []

  /** sorted[k]: ese tipo de cara se dibuja de lejos a cerca (lo translúcido). */
  constructor(private readonly renderer: THREE.WebGLRenderer, materials: THREE.Material[], private readonly sorted: boolean[]) {
    const gl = this.gl = renderer.getContext() as WebGL2RenderingContext
    this.occ = new Occlusion(renderer)
    this.byRuns = !gl.getExtension('WEBGL_multi_draw')
    // Con los mismos atributos que las mallas normales, que de ellos depende el programa.
    // Sin `lit`: three pone entonces su valor por defecto, y vale para los que no lo traen.
    const g = this.geo = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Uint16Array(4), 4))
    g.setAttribute('palIdx', new THREE.BufferAttribute(new Uint16Array(1), 1))
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(2), 2, true))
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(4), 4, true))
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(3), 1))
    g.setDrawRange(0, 0)
    this.lists = materials.map(() => new Set())
    this.proxies = materials.map((mat, k) => {
      const m = new THREE.Mesh(g, mat)
      m.frustumCulled = false
      // Las posiciones salen del shader en pasos de 1/PACK_STEPS, desde el centro de la build.
      m.matrixAutoUpdate = false
      m.matrix.makeScale(STEP, STEP, STEP)
      m.renderOrder = sorted[k] ? 1 : 0
      m.onAfterRender = (r, _s, camera, _g, material) => { if (r === this.renderer) this.draw(k, camera, material) }
      return m
    })
    const i = new Uint16Array(RUN * 6)
    for (let q = 0, k = 0, v = 0; q < RUN; q++, v += 4) { i[k++] = v; i[k++] = v + 1; i[k++] = v + 2; i[k++] = v; i[k++] = v + 2; i[k++] = v + 3 }
    this.index = gl.createBuffer()!
    this.inst = gl.createBuffer()!
    const prev = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.index)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, i, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null)
    gl.bindVertexArray(this.runVao = gl.createVertexArray())
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.index)
    gl.bindVertexArray(prev)
  }

  /** Hay vaivén de hojas: una cara torcida se puede ver desde detrás de su plano. */
  get waves(): boolean { return this._waves }
  set waves(on: boolean) { this._waves = on; this.occ.pad = on ? 0.1 : 0.02 }

  /** Lo que se ha ahorrado desde la última vez por no dibujar lo tapado, en ms (a ojo). */
  takeSaved(): number {
    const ms = (this.full - this.cost) * QUAD_MS
    this.full = this.cost = 0
    return ms
  }

  add(m: THREE.Mesh, kind: number): void { this.lists[kind].add(m) }
  remove(m: THREE.Mesh): void { for (const l of this.lists) l.delete(m) }

  /** Lo que ocupan en la GPU las páginas de datos y lo demás. */
  get bytes(): number {
    let n = this.batch.byteLength + this.occ.gpuBytes
    for (const p of this.pages) n += p.space.size * 8
    return n
  }

  upload(b: QuadBuffers): RawGeo {
    const gl = this.gl, st = this.renderer.state as unknown as GLState
    const len = b.data.length / 2
    const [page, start] = this.alloc(len)
    st.bindTexture(gl.TEXTURE_2D, page.tex)
    st.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    st.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    st.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    // Hasta el final de la fila, las filas enteras y lo que sobra.
    for (let at = 0; at < len;) {
      const x = (start + at) % PAGE_W, y = (start + at) >> PAGE_BITS, left = len - at
      const w = x || left < PAGE_W ? Math.min(left, PAGE_W - x) : PAGE_W, h = w === PAGE_W ? Math.floor(left / PAGE_W) : 1
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RG_INTEGER, gl.UNSIGNED_INT, b.data, at * 2)
      at += w * h
    }
    const ns = b.places.length, first = this.occ.take(ns), box = this.occ.boxes
    const rows = b.heads.length, cells = this.takeCells(rows)
    this.heads.set(b.heads, cells)
    this.cellSec.set(b.cellSec, cells)
    this.rows.set(b.layers, cells * SECTION)
    if (this.secs.length < (first + ns) * 2) {
      const s = new Uint32Array(this.occ.mask.length * 2)
      s.set(this.secs)
      this.secs = s
    }
    for (let i = 0; i < ns; i++) {
      this.secs[(first + i) * 2] = b.places[i]
      this.secs[(first + i) * 2 + 1] = b.secQuads[i]
    }
    this.occ.own(first, ns, () => { raw.keptFor = 0; raw.vis = -1 })
    for (let i = 0; i < ns * 6; i++) box[first * 6 + i] = b.origin[i % 3] + b.boxes[i] / BOX_STEPS
    this.occ.put(first, ns)
    const raw: RawGeo = { page, start, len, head: start + b.head, quad: b.first, quads: b.quads, origin: b.origin, first, count: ns, cells, rows, groups: b.groupsAt.map((c) => cells + c), height: b.height, layers: [0, 0], box: [], key: 0, whole: false, kept: null, keptFor: 0, keptQuads: 0, vis: -1 }
    return raw
  }

  private takeCells(n: number): number {
    const at = this.cellSpace.take(n)
    if (at >= 0) return at
    const old = this.cellSpace.size, size = Math.max(old * 2, old + n)
    const heads = new Uint32Array(size), sec = new Uint16Array(size), rows = new Uint32Array(size * SECTION), space = new Ranges(size)
    heads.set(this.heads)
    sec.set(this.cellSec)
    rows.set(this.rows)
    space.free.splice(0, 1, ...this.cellSpace.free)
    space.give(old, size - old)
    this.heads = heads
    this.cellSec = sec
    this.rows = rows
    this.cellSpace = space
    return space.take(n)
  }

  free(raw: RawGeo): void {
    const p = this.pages.indexOf(raw.page)
    if (p < 0) return
    this.occ.give(raw.first, raw.count)
    this.cellSpace.give(raw.cells, raw.rows)
    raw.page.space.give(raw.start, raw.len)
    if (raw.page.space.empty) { this.gl.deleteTexture(raw.page.tex); this.pages.splice(p, 1) }
  }

  private alloc(len: number): [Page, number] {
    for (const p of this.pages) {
      const at = p.space.take(len)
      if (at >= 0) return [p, at]
    }
    const gl = this.gl, h = Math.max(PAGE_H, Math.ceil(len / PAGE_W))
    const tex = gl.createTexture()!
    ;(this.renderer.state as unknown as GLState).bindTexture(gl.TEXTURE_2D, tex)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32UI, PAGE_W, h)
    const p: Page = { tex, space: new Ranges(PAGE_W * h), near: 0, rank: 0 }
    this.pages.push(p)
    return [p, p.space.take(len)]
  }

  dispose(): void {
    const gl = this.gl
    for (const v of this.vaos.values()) gl.deleteVertexArray(v)
    this.vaos.clear()
    gl.deleteVertexArray(this.runVao)
    this.runVao = null
    gl.deleteBuffer(this.index)
    gl.deleteBuffer(this.inst)
    for (const p of this.pages) gl.deleteTexture(p.tex)
    this.pages.length = 0
    this.occ.dispose()
    for (const p of this.proxies) p.removeFromParent()
    this.geo.dispose()
    for (const l of this.lists) l.clear()
  }

  private locsOf(p: WebGLProgram): Locs {
    let l = this.locs.get(p)
    if (!l) this.locs.set(p, l = { on: this.gl.getUniformLocation(p, 'cdOn'), run: this.gl.getUniformLocation(p, 'cdRun'), org: this.gl.getUniformLocation(p, 'cdOrg'), inst: this.gl.getAttribLocation(p, 'cdInst') })
    return l
  }

  private reserve(n: number): void {
    if (n <= this.batch.length) return
    const b = new Float32Array(Math.max(n, this.batch.length * 2))
    b.set(this.batch)
    this.batch = b
  }

  // Lo que se ve de una malla, en `batch`. `facing`: sin los grupos que dan la espalda: en
  // perspectiva, según de qué lado de la sección esté la cámara; en ortográfica, según
  // hacia dónde mire.
  //
  // Casi siempre es lo mismo que en el frame anterior: si la malla está entera en el
  // encuadre y la cámara fuera de ella en los tres ejes, solo depende de por qué lado la
  // mira, de qué secciones están tapadas (Occlusion avisa si cambian) y del corte.
  private collect(raw: RawGeo, blend: boolean, facing: boolean, persp: boolean, eye: number[]): void {
    const b = raw.box
    let side = 0
    if (raw.whole) {
      if (persp) for (let x = 0; x < 3; x++) { const c = eye[x]; side = side * 2 + (c > b[x + 3] ? 1 : 0); if (c >= b[x] && c <= b[x + 3]) { side = -1; break } }
      else for (let x = 0; x < 3; x++) side = side * 3 + (eye[x] > 1e-4 ? 2 : eye[x] < -1e-4 ? 1 : 0)
    }
    // 27 lados, dos bits y las dos capas del corte (hasta 65).
    const key = raw.whole && side >= 0 ? 1 + ((side * 2 + (persp ? 1 : 0)) * 2 + (facing ? 1 : 0)) * 2 + (this.hide ? 1 : 0) + 256 * (raw.layers[0] * 128 + raw.layers[1]) : 0
    if (key && raw.keptFor === key) {
      const k = raw.kept!
      this.reserve(this.n * 3 + k.length)
      this.batch.set(k, this.n * 3)
      this.n += k.length / 3
      this.drawn += raw.keptQuads
      return
    }
    const n = this.n, d = this.drawn
    this.scan(raw, blend, facing, persp, eye)
    if (!key) return
    const len = (this.n - n) * 3
    if (raw.kept?.length !== len) raw.kept = new Float32Array(len)
    raw.kept.set(this.batch.subarray(n * 3, n * 3 + len))
    raw.keptFor = key
    raw.keptQuads = this.drawn - d
  }

  // Si sale a cuenta dibujar una malla de un tirón, con lo tapado incluido, apunta en `runs`
  // los grupos que se ven desde donde está la cámara.
  private inRuns(raw: RawGeo, facing: boolean, persp: boolean, eye: number[], always = false): boolean {
    if (!this.byRuns || raw.layers[0] > 0 || raw.layers[1] < raw.height) return false
    let vis = raw.quads
    if (this.hide) {
      if (raw.vis < 0) {
        const { mask } = this.occ, { secs } = this
        let n = 0
        for (let s = raw.first, e = s + raw.count; s < e; s++) if (mask[s]) n += secs[s * 2 + 1]
        raw.vis = n
      }
      vis = raw.vis
    }
    const b = raw.box, bits = facing ? groupBits(persp, eye, b[0], b[1], b[2], b[3], b[4], b[5]) : 127
    const { heads, runs } = this, { groups } = raw, n = runs.length
    let from = 0, to = 0, quads = 0
    for (let g = 0; g < QUAD_GROUPS; g++) {
      if (!(bits >> g & 1)) continue
      const st = heads[groups[g]], en = heads[groups[g + 1]]
      if (en === st) continue
      if (st !== to) { if (to > from) runs.push(raw.head, raw.quad + from, to - from); from = st }
      to = en
      quads += en - st
    }
    if (to > from) runs.push(raw.head, raw.quad + from, to - from)
    // De las que asoman por el borde de la pantalla, en tandas sobra más.
    const each = raw.whole ? BATCH_COST : BATCH_COST / 2, one = quads + (runs.length - n) / 3 * RUN_COST, some = quads * vis / raw.quads * each
    this.full += Math.min(one, quads * each)
    this.cost += Math.min(one, some)
    if (one > some && !always) { runs.length = n; return false }
    while (this.runOf.length < runs.length / 3) this.runOf.push(raw)
    this.drawn += quads
    return true
  }

  // Si la cámara está a más de FAR_BLEND bloques de la caja de una malla.
  private farFrom(raw: RawGeo, eye: number[]): boolean {
    const b = raw.box
    let d = 0
    for (let x = 0; x < 3; x++) { const k = Math.max(b[x] - eye[x], 0, eye[x] - b[x + 3]); d += k * k }
    return d > FAR_BLEND * FAR_BLEND
  }

  // Pasa por miles de secciones por frame: todo a mano y sin llamar a casi nada.
  private scan(raw: RawGeo, blend: boolean, facing: boolean, persp: boolean, eye: number[]): void {
    const { head, quad, whole, first, count, groups } = raw, a = raw.layers[0], z = raw.layers[1], cut = a > 0 || z < raw.height
    const { heads, cellSec, rows, secs, order, dist } = this
    const { boxes, mask } = this.occ, pl = this.planes, hide = this.hide
    if (this.bits.length < count) {
      const n = count * 2
      this.bits = new Uint8Array(n); this.lows = new Uint8Array(n); this.highs = new Uint8Array(n); this.cellOf = new Int32Array(n * QUAD_GROUPS)
    }
    const { bits, lows, highs, cellOf } = this
    // Qué grupos se ven de cada sección.
    let any = 0
    for (let i = 0; i < count; i++) {
      bits[i] = 0
      const s = first + i
      if (hide && mask[s] === 0) continue
      if (cut) {
        const y0 = (secs[s * 2] >> SEC_Y) * SECTION
        if (z <= y0 || a >= y0 + SECTION) continue
        lows[i] = a > y0 ? a - y0 : 0
        highs[i] = z < y0 + SECTION ? z - y0 : SECTION
      }
      const o = s * 6
      const x0 = boxes[o], v0 = boxes[o + 1], z0 = boxes[o + 2], x1 = boxes[o + 3], v1 = boxes[o + 4], z1 = boxes[o + 5]
      if (!whole) {
        let p = 0
        while (p < 24) {
          const nx = pl[p], ny = pl[p + 1], nz = pl[p + 2]
          if (nx * (nx > 0 ? x1 : x0) + ny * (ny > 0 ? v1 : v0) + nz * (nz > 0 ? z1 : z0) + pl[p + 3] < 0) break
          p += 4
        }
        if (p < 24) continue
      }
      any |= bits[i] = facing ? groupBits(persp, eye, x0, v0, z0, x1, v1, z1) : 127
    }
    if (!any) return
    this.reserve(Math.ceil(this.n + raw.quads / BATCH + raw.rows) * 3)
    const out = this.batch
    let n = this.n * 3, from = 0, to = 0, drawn = 0
    // Lo translúcido, sección a sección de lejos a cerca. En una rejilla vale ir eje por
    // eje: un rayo que sale de la cámara nunca vuelve atrás en ninguno.
    let k = 0
    if (blend) {
      const e = [0, 0, 0]
      for (let x = 0; x < 3; x++) e[x] = persp ? Math.floor((eye[x] - raw.origin[x]) / SECTION) : eye[x] > 0 ? 1e3 : -1e3
      cellOf.fill(-1, 0, count * QUAD_GROUPS)
      for (let g = 0; g < QUAD_GROUPS; g++) for (let c = groups[g]; c < groups[g + 1]; c++) cellOf[cellSec[c] * QUAD_GROUPS + g] = c
      for (let i = 0; i < count; i++) {
        if (!bits[i]) continue
        const p = secs[(first + i) * 2]
        dist[i] = (Math.abs((p >> SEC_Y) - e[1]) * 4096 + Math.abs((p & 15) - e[0])) * 4096 + Math.abs(((p >> SEC_Z) & 15) - e[2])
        order[k++] = i
      }
      order.length = k
      if (k > 1) order.sort((p, q) => dist[q] - dist[p])
      k *= QUAD_GROUPS
    }
    // Lo opaco, grupo a grupo: lo que queda seguido va junto, y hay menos tandas a medias.
    for (let g = 0; g < (blend ? 1 : QUAD_GROUPS); g++) {
      if (!blend && !(any >> g & 1)) continue
      const c1 = blend ? k : groups[g + 1]
      for (let c0 = blend ? 0 : groups[g]; c0 < c1; c0++) {
        let c = c0, i = 0
        if (blend) {
          const h = c0 % QUAD_GROUPS
          i = order[(c0 - h) / QUAD_GROUPS]
          if (!(bits[i] >> h & 1) || (c = cellOf[i * QUAD_GROUPS + h]) < 0) continue
        } else if (!(bits[i = cellSec[c]] >> g & 1)) continue
        const st = cut && lows[i] ? rows[c * SECTION + lows[i]] : heads[c], en = cut && highs[i] < SECTION ? rows[c * SECTION + highs[i]] : heads[c + 1]
        if (en <= st) continue
        if (st !== to) {
          drawn += to - from
          for (; from < to; from += BATCH, n += 3) { out[n] = head; out[n + 1] = to - from; out[n + 2] = quad + from }
          from = st
        }
        to = en
      }
    }
    drawn += to - from
    for (; from < to; from += BATCH, n += 3) { out[n] = head; out[n + 1] = to - from; out[n + 2] = quad + from }
    this.n = n / 3
    this.drawn += drawn
  }

  private draw(kind: number, camera: THREE.Camera, material: THREE.Material): void {
    const list = this.lists[kind]
    if (!list.size) return
    // La unidad de textura que le ha dado three a cdTex está en su copia del uniform.
    const cur = (this.renderer.properties.get(material) as { currentProgram?: { program: WebGLProgram; getUniforms(): { map: Record<string, { cache: number[] } | undefined> } } }).currentProgram
    const unit = cur?.getUniforms().map.cdTex?.cache[0]
    if (!cur || unit === undefined) return
    const gl = this.gl, l = this.locsOf(cur.program), st = this.renderer.state as unknown as GLState
    _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem)
    const pl = this.planes
    _f.planes.forEach((p, i) => { pl[i * 4] = p.normal.x; pl[i * 4 + 1] = p.normal.y; pl[i * 4 + 2] = p.normal.z; pl[i * 4 + 3] = p.constant })
    const v = camera.matrixWorldInverse.elements, w = camera.matrixWorld.elements
    const persp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera
    const eye = persp ? [w[12], w[13], w[14]] : [w[8], w[9], w[10]]
    const blend = this.sorted[kind], hide = this.hide, mask = this.occ.mask
    const todo: RawGeo[] = []
    for (const p of this.pages) p.near = -Infinity
    for (const m of list) {
      if (!m.visible) continue
      const geo = m.geometry, raw = geo.userData.raw as RawGeo
      if (geo.drawRange.count === 0) continue
      if (hide) {
        let i = raw.first
        const e = i + raw.count
        while (i < e && !mask[i]) i++
        // Tapada entera (de la mitad de los grupos, más o menos, se vería el lado de atrás).
        if (i === e) { if (!blend) this.full += raw.quads / 2; continue }
      }
      const b = raw.box
      if (!b.length) { const w = geo.userData.world as THREE.Box3; b.push(w.min.x, w.min.y, w.min.z, w.max.x, w.max.y, w.max.z) }
      let whole = true, out = false
      for (let p = 0; p < 24 && !out; p += 4) {
        const x = pl[p], y = pl[p + 1], z = pl[p + 2], c = pl[p + 3]
        out = x * b[x > 0 ? 3 : 0] + y * b[y > 0 ? 4 : 1] + z * b[z > 0 ? 5 : 2] + c < 0
        if (whole) whole = x * b[x > 0 ? 0 : 3] + y * b[y > 0 ? 1 : 4] + z * b[z > 0 ? 2 : 5] + c >= 0
      }
      if (out) continue
      raw.whole = whole
      const d = v[2] * (b[0] + b[3]) + v[6] * (b[1] + b[4]) + v[10] * (b[2] + b[5])   // más grande, más cerca
      raw.key = d
      if (d > raw.page.near) raw.page.near = d
      todo.push(raw)
    }
    if (!todo.length) return
    // Lo opaco, por páginas para gastar menos dibujos, y en cada una de cerca a lejos.
    if (blend) todo.sort((a, b) => a.key - b.key)
    else {
      [...this.pages].sort((a, b) => b.near - a.near).forEach((p, i) => { p.rank = i })
      for (const r of todo) r.key -= r.page.rank * 1e7
      todo.sort((a, b) => b.key - a.key)
    }
    // La sombra se pinta por las dos caras y necesita todos los grupos.
    const facing = material.side === THREE.FrontSide && !this._waves
    this.n = 0
    const runs = this.runs
    runs.length = this.runOf.length = 0
    // De cada página seguida, dónde empieza lo suyo en `batch` y en `runs`.
    const parts: [Page, number, number][] = []
    for (const raw of todo) {
      if (parts[parts.length - 1]?.[0] !== raw.page) parts.push([raw.page, this.n, runs.length])
      // Lo translúcido de lejos, de un tirón siempre: con solo las mallas ordenadas entre sí
      // basta, y si cambiara de forma según lo tapado, cambiaría el orden y el color.
      const far = !blend || (persp && this.farFrom(raw, eye))
      if (!far || !this.inRuns(raw, facing, persp, eye, blend)) this.collect(raw, blend, facing, persp, eye)
    }
    if (!this.n && !runs.length) return
    const prev = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    let vao = this.vaos.get(l.inst)
    if (!vao) {
      this.vaos.set(l.inst, vao = gl.createVertexArray()!)
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.index)
      gl.enableVertexAttribArray(l.inst)
      gl.vertexAttribDivisor(l.inst, 1)
    } else gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst)
    // En Firefox, STATIC aunque cambie en cada frame: ANGLE solo le pasa a D3D11 el búfer tal
    // cual si lo es; los otros los copia él vértice a vértice. En Chrome y Edge, al revés: con
    // STATIC cada subida tarda el triple.
    if (this.n) gl.bufferData(gl.ARRAY_BUFFER, this.batch, this.byRuns ? gl.STATIC_DRAW : gl.STREAM_DRAW, 0, this.n * 3)
    for (let i = 0; i < parts.length; i++) {
      const [page, from, r0] = parts[i], to = i + 1 < parts.length ? parts[i + 1][1] : this.n, r1 = i + 1 < parts.length ? parts[i + 1][2] : runs.length
      if (from === to && r0 === r1) continue
      st.bindTexture(gl.TEXTURE_2D, page.tex, gl.TEXTURE0 + unit)
      if (r1 > r0) {
        gl.bindVertexArray(this.runVao)
        gl.uniform1i(l.on, 2)
        let last: RawGeo | null = null
        for (let r = r0; r < r1; r += 3) {
          const raw = this.runOf[r / 3], o = raw.origin
          if (raw !== last) gl.uniform3f(l.org, o[0] * PACK_STEPS, o[1] * PACK_STEPS, o[2] * PACK_STEPS)
          last = raw
          for (let q = 0; q < runs[r + 2]; q += RUN) {
            gl.uniform3f(l.run, runs[r], RUN, runs[r + 1] + q)
            gl.drawElements(gl.TRIANGLES, Math.min(RUN, runs[r + 2] - q) * 6, gl.UNSIGNED_SHORT, 0)
          }
        }
      }
      if (from === to) continue
      gl.bindVertexArray(vao)
      gl.uniform1i(l.on, 1)
      gl.vertexAttribPointer(l.inst, 3, gl.FLOAT, false, 12, from * 12)
      gl.drawElementsInstanced(gl.TRIANGLES, BATCH * 6, gl.UNSIGNED_SHORT, 0, to - from)
    }
    // Como lo dejó three, que recuerda lo último que puso y no lo repite.
    gl.bindVertexArray(prev)
    gl.uniform1i(l.on, 0)
  }
}
