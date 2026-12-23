// Dibujo directo de los trozos de una build gigante. Con miles de mallas, a three se le
// va el frame en el trabajo por objeto (ordenarlas, comparar atributos, uniforms), no en
// dibujar. Aquí hay una malla vacía por tipo de cara: three prepara con ella el material
// (programa, texturas, mezcla, planos de corte) y, justo después, `draw` dibuja todos los
// trozos de ese tipo cambiando solo la posición y dónde están sus datos.
//
// Los datos (quadPack.ts) no van en atributos sino en texturas de enteros: el vertex
// shader saca de ahí cada vértice con gl_VertexID. Los shaders son los de siempre con ese
// paso delante (pullPatch), y con las mallas normales, como la tapa del corte, siguen
// leyendo los atributos.

import * as THREE from 'three'
import { PACK_STEPS } from './buildMesh'
import { QuadBuffers, QUAD_GROUPS, GROUP_AXIS, GROUP_SIGN } from './quadPack'

const STEP = 1 / PACK_STEPS
// Páginas de datos: 2048 x 1024 texels de 8 bytes (16 MB), más altas si un trozo no cabe.
const PAGE_BITS = 11, PAGE_W = 1 << PAGE_BITS, PAGE_H = 1024

interface Page { tex: WebGLTexture; size: number; free: [number, number][] }

/** Dónde están en la GPU los datos de una malla, y qué capas suyas se enseñan. */
export interface RawGeo {
  page: Page
  start: number
  len: number
  quads: number
  at: [number, number, number]
  origin: [number, number, number]
  starts: Uint32Array
  layers: [number, number]
}

interface Locs { mv: WebGLUniformLocation | null; model: WebGLUniformLocation | null; at: WebGLUniformLocation | null }
interface IndexTier { vao: WebGLVertexArrayObject; buf: WebGLBuffer; type: number; bytes: number }
interface MultiDraw { multiDrawElementsWEBGL(mode: number, counts: Int32Array, co: number, type: number, offsets: Int32Array, oo: number, n: number): void }
interface GLState { bindTexture(type: number, tex: WebGLTexture | null, slot?: number): void; pixelStorei(name: number, v: number | boolean): void }

const _m = new THREE.Matrix4(), _f = new THREE.Frustum()

// Lo que ven las mallas normales: cdAt a cero (se leen los atributos) y una textura
// cualquiera del tipo que pide el shader.
const dummy = new THREE.DataTexture(new Uint32Array(2), 1, 1, THREE.RGIntegerFormat, THREE.UnsignedIntType)
dummy.internalFormat = 'RG32UI'
dummy.needsUpdate = true
const U_TEX = { value: dummy }, U_AT = { value: new THREE.Vector4() }

/**
 * Hace que el vertex shader saque position, uv, color, palIdx y lit de los datos de
 * quadPack si se dibuja un trozo. Va detrás de los demás parches, que son los que
 * declaran palIdx y lit.
 */
export function pullPatch(sh: THREE.WebGLProgramParametersWithUniforms): void {
  sh.uniforms.cdTex = U_TEX
  sh.uniforms.cdAt = U_AT
  const v = sh.vertexShader
  const pal = v.includes('attribute float palIdx'), lit = v.includes('attribute vec4 lit')
  sh.vertexShader = v.replace('void main() {', `
uniform highp usampler2D cdTex;
uniform highp ivec4 cdAt;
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
  if (cdAt.y <= cdAt.x) {
    cdPos = position;
    cdUv = uv;
#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
    cdCol = color;
#endif
    ${pal ? 'cdPal = palIdx;' : ''}
    ${lit ? 'cdLit = lit;' : ''}
    return;
  }
  int q = gl_VertexID >> 2, c = gl_VertexID & 3;
  uvec2 r = cdT(cdAt.x + q);
  int f = cdAt.y + 6 * int((r.y & 65535u) | (((r.x >> 21) & 31u) << 16));
  uvec2 p = cdT(f + c);
  cdPos = vec3(uvec3(r.x, r.x >> 7, r.x >> 14) % 128u * ${PACK_STEPS}u + uvec3(p.x & 65535u, p.x >> 16, p.y & 65535u));
  uint t = cdT2(f + 4, c);
  cdUv = vec2(t & 65535u, t >> 16) / 65535.0;
#if defined( USE_COLOR_ALPHA )
  cdCol = cdBytes(cdT2(cdAt.z + 2 * int((r.y >> 16) | ((r.x >> 26) << 16)), c));
#elif defined( USE_COLOR )
  cdCol = cdBytes(cdT2(cdAt.z + 2 * int((r.y >> 16) | ((r.x >> 26) << 16)), c)).rgb;
#endif
  ${pal ? 'cdPal = float(p.y >> 16);' : ''}
  ${lit ? `cdLit = lit;
  if (cdAt.w > 0) {
    int n = cdAt.y - cdAt.x;
    cdLit = cdBytes(cdT2(cdAt.w + ((n + 1) >> 1) + 2 * int(cdT2(cdAt.w + 2 * (q >> 2), q & 3)), c));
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

export class ChunkDraw {
  readonly proxies: THREE.Mesh[]
  /** Hay vaivén de hojas: una cara torcida se puede ver desde detrás de su plano. */
  waves = false
  private readonly lists: Set<THREE.Mesh>[]
  private readonly gl: WebGL2RenderingContext
  private readonly multi: MultiDraw | null
  private readonly pages: Page[] = []
  private readonly tiers = new Map<number, IndexTier>()
  private readonly locs = new WeakMap<WebGLProgram, Locs>()
  private readonly mv = new Float32Array(16)
  private readonly model = new Float32Array(16)
  private readonly counts = new Int32Array(QUAD_GROUPS)
  private readonly offs = new Int32Array(QUAD_GROUPS)
  private readonly geo: THREE.BufferGeometry

  /** sorted[k]: ese tipo de cara se dibuja de lejos a cerca (lo translúcido). */
  constructor(private readonly renderer: THREE.WebGLRenderer, materials: THREE.Material[], private readonly sorted: boolean[]) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
    this.multi = this.gl.getExtension('WEBGL_multi_draw') as MultiDraw | null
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
      m.matrixAutoUpdate = false
      m.renderOrder = sorted[k] ? 1 : 0
      m.onAfterRender = (r, _s, camera, _g, material) => { if (r === this.renderer) this.draw(k, m, camera, material) }
      return m
    })
  }

  add(m: THREE.Mesh, kind: number): void { this.lists[kind].add(m) }
  remove(m: THREE.Mesh): void { for (const l of this.lists) l.delete(m) }

  /** Lo que ocupan en la GPU las páginas de datos y los índices. */
  get bytes(): number {
    let n = 0
    for (const p of this.pages) n += p.size * 8
    for (const [q, t] of this.tiers) n += q * 6 * t.bytes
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
    const [s, c, l] = b.at
    return {
      page, start, len, quads: b.quads, origin: b.origin, starts: b.starts, layers: [0, 0],
      at: [start + s, start + c, l ? start + l : 0],
    }
  }

  free(raw: RawGeo): void {
    const f = raw.page.free, p = this.pages.indexOf(raw.page)
    if (p < 0) return
    let i = 0
    while (i < f.length && f[i][0] < raw.start) i++
    f.splice(i, 0, [raw.start, raw.len])
    for (let k = Math.min(i, f.length - 2); k >= Math.max(0, i - 1); k--) if (f[k][0] + f[k][1] === f[k + 1][0]) { f[k][1] += f[k + 1][1]; f.splice(k + 1, 1) }
    if (f[0][1] === raw.page.size) { this.gl.deleteTexture(raw.page.tex); this.pages.splice(p, 1) }
  }

  private alloc(len: number): [Page, number] {
    for (const p of this.pages) for (let i = 0; i < p.free.length; i++) {
      const f = p.free[i]
      if (f[1] < len) continue
      const at = f[0]
      f[0] += len; f[1] -= len
      if (!f[1]) p.free.splice(i, 1)
      return [p, at]
    }
    const gl = this.gl, h = Math.max(PAGE_H, Math.ceil(len / PAGE_W)), size = PAGE_W * h
    const tex = gl.createTexture()!
    ;(this.renderer.state as unknown as GLState).bindTexture(gl.TEXTURE_2D, tex)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32UI, PAGE_W, h)
    const p: Page = { tex, size, free: len < size ? [[len, size - len]] : [] }
    this.pages.push(p)
    return [p, 0]
  }

  dispose(): void {
    const gl = this.gl
    for (const t of this.tiers.values()) { gl.deleteVertexArray(t.vao); gl.deleteBuffer(t.buf) }
    this.tiers.clear()
    for (const p of this.pages) gl.deleteTexture(p.tex)
    this.pages.length = 0
    for (const p of this.proxies) p.removeFromParent()
    this.geo.dispose()
    for (const l of this.lists) l.clear()
  }

  // Todos los índices son 0,1,2,0,2,3...: un búfer por tamaño, para todas las mallas. Hacen
  // falta para que la GPU calcule cada vértice una vez y no las 2 en que se usa.
  private tier(quads: number): IndexTier {
    let n = 1024
    while (n < quads) n *= 2
    let t = this.tiers.get(n)
    if (!t) {
      const gl = this.gl, big = n * 4 > 65536
      const i = big ? new Uint32Array(n * 6) : new Uint16Array(n * 6)
      for (let q = 0, k = 0, v = 0; q < n; q++, v += 4) { i[k++] = v; i[k++] = v + 1; i[k++] = v + 2; i[k++] = v; i[k++] = v + 2; i[k++] = v + 3 }
      t = { vao: gl.createVertexArray()!, buf: gl.createBuffer()!, type: big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, bytes: big ? 4 : 2 }
      gl.bindVertexArray(t.vao)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.buf)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, i, gl.STATIC_DRAW)
      this.tiers.set(n, t)
    }
    return t
  }

  private locsOf(p: WebGLProgram): Locs {
    let l = this.locs.get(p)
    if (!l) {
      const gl = this.gl
      l = { mv: gl.getUniformLocation(p, 'modelViewMatrix'), model: gl.getUniformLocation(p, 'modelMatrix'), at: gl.getUniformLocation(p, 'cdAt') }
      this.locs.set(p, l)
    }
    return l
  }

  private draw(kind: number, proxy: THREE.Mesh, camera: THREE.Camera, material: THREE.Material): void {
    const list = this.lists[kind]
    if (!list.size) return
    // La unidad de textura que le ha dado three a cdTex está en su copia del uniform.
    const cur = (this.renderer.properties.get(material) as { currentProgram?: { program: WebGLProgram; getUniforms(): { map: Record<string, { cache: number[] } | undefined> } } }).currentProgram
    const unit = cur?.getUniforms().map.cdTex?.cache[0]
    if (!cur || unit === undefined) return
    const gl = this.gl, l = this.locsOf(cur.program), st = this.renderer.state as unknown as GLState
    _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem)
    const v = camera.matrixWorldInverse.elements
    const todo: { m: THREE.Mesh; d: number }[] = []
    for (const m of list) {
      if (!m.visible || m.geometry.drawRange.count === 0) continue
      const b = m.geometry.userData.world as THREE.Box3
      if (!_f.intersectsBox(b)) continue
      const x = (b.min.x + b.max.x) / 2, y = (b.min.y + b.max.y) / 2, z = (b.min.z + b.max.z) / 2
      todo.push({ m, d: v[2] * x + v[6] * y + v[10] * z })   // más grande, más cerca
    }
    if (!todo.length) return
    todo.sort(this.sorted[kind] ? (a, b) => a.d - b.d : (a, b) => b.d - a.d)
    // Qué grupos dan la espalda: en perspectiva, según de qué lado del trozo esté la
    // cámara; en ortográfica, según hacia dónde mire, igual para todos. La sombra se
    // pinta por las dos caras y necesita todos.
    const cull = material.side === THREE.FrontSide && !this.waves
    const persp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera
    const w = camera.matrixWorld.elements
    const eye = persp ? [w[12], w[13], w[14]] : [w[8], w[9], w[10]]
    const prev = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const mv = this.mv, mo = this.model, { counts, offs } = this
    for (let i = 0; i < 12; i++) mv[i] = v[i] * STEP
    mv[15] = 1
    mo[0] = mo[5] = mo[10] = STEP; mo[15] = 1
    let vao: WebGLVertexArrayObject | null = null
    for (const { m } of todo) {
      const raw = m.geometry.userData.raw as RawGeo, o = raw.origin
      const h1 = raw.starts.length / QUAD_GROUPS, [a, z] = raw.layers
      const b = m.geometry.userData.world as THREE.Box3
      let n = 0, end = -1
      for (let g = 0; g < QUAD_GROUPS; g++) {
        const s = raw.starts[g * h1 + a], e = raw.starts[g * h1 + z]
        if (e <= s) continue
        const x = GROUP_AXIS[g], sg = GROUP_SIGN[g]
        if (cull && sg) {
          const c = eye[x], lo = b.min.getComponent(x), hi = b.max.getComponent(x)
          if (persp ? (sg > 0 ? c < lo : c > hi) : c * sg < -1e-4) continue
        }
        if (s === end) counts[n - 1] += (e - s) * 6
        else { counts[n] = (e - s) * 6; offs[n++] = s * 6 }
        end = e
      }
      if (!n) continue
      const t = this.tier(raw.quads)
      if (t.vao !== vao) gl.bindVertexArray(vao = t.vao)
      st.bindTexture(gl.TEXTURE_2D, raw.page.tex, gl.TEXTURE0 + unit)
      mv[12] = v[0] * o[0] + v[4] * o[1] + v[8] * o[2] + v[12]
      mv[13] = v[1] * o[0] + v[5] * o[1] + v[9] * o[2] + v[13]
      mv[14] = v[2] * o[0] + v[6] * o[1] + v[10] * o[2] + v[14]
      if (l.mv) gl.uniformMatrix4fv(l.mv, false, mv)
      if (l.model) { mo[12] = o[0]; mo[13] = o[1]; mo[14] = o[2]; gl.uniformMatrix4fv(l.model, false, mo) }
      gl.uniform4i(l.at, raw.start, raw.at[0], raw.at[1], raw.at[2])
      for (let i = 0; i < n; i++) offs[i] *= t.bytes
      if (n > 1 && this.multi) this.multi.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 0, t.type, offs, 0, n)
      else for (let i = 0; i < n; i++) gl.drawElements(gl.TRIANGLES, counts[i], t.type, offs[i])
    }
    // Como lo dejó three, que recuerda lo último que puso y no lo repite.
    gl.bindVertexArray(prev)
    gl.uniform4i(l.at, 0, 0, 0, 0)
    if (l.mv) gl.uniformMatrix4fv(l.mv, false, proxy.modelViewMatrix.elements)
    if (l.model) gl.uniformMatrix4fv(l.model, false, proxy.matrixWorld.elements)
  }
}
