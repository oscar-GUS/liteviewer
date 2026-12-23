// Dibujo directo de los trozos de una build gigante. Con miles de mallas, a three se le
// va el frame en el trabajo por objeto (ordenarlas, comparar atributos, uniforms), no en
// dibujar. Aquí hay una malla vacía por tipo de cara: three prepara con ella el material
// (programa, texturas, mezcla, planos de corte) y, justo después, `draw` dibuja todos los
// trozos de ese tipo cambiando solo la posición y los búferes. Los shaders son los mismos.

import * as THREE from 'three'
import { PackedBuffers, PACK_STEPS } from './buildMesh'

const STEP = 1 / PACK_STEPS

/** Búferes en la GPU de una malla compacta. */
export interface RawGeo {
  vbo: WebGLBuffer
  cbo: WebGLBuffer
  lbo: WebGLBuffer | null
  quads: number
  origin: [number, number, number]
  /** Estado de atributos por programa: cada uno pone los suyos donde quiere. */
  vaos: Map<WebGLProgram, WebGLVertexArrayObject>
}

interface Locs {
  mv: WebGLUniformLocation | null
  model: WebGLUniformLocation | null
  position: number; palIdx: number; uv: number; color: number; lit: number
}
interface IndexTier { buf: WebGLBuffer; type: number; bytes: number }

const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _b = new THREE.Box3()

export class ChunkDraw {
  readonly proxies: THREE.Mesh[]
  private readonly lists: Set<THREE.Mesh>[]
  private readonly gl: WebGL2RenderingContext
  private readonly tiers = new Map<number, IndexTier>()
  private readonly locs = new WeakMap<WebGLProgram, Locs>()
  private readonly mv = new Float32Array(16)
  private readonly model = new Float32Array(16)
  private readonly geo: THREE.BufferGeometry

  /** sorted[k]: ese tipo de cara se dibuja de lejos a cerca (lo translúcido). */
  constructor(private readonly renderer: THREE.WebGLRenderer, materials: THREE.Material[], private readonly sorted: boolean[]) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
    // Con los mismos atributos que los trozos, que de ellos depende el programa. Sin
    // `lit`: three pone entonces su valor por defecto, y vale para los que no lo traen.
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
      m.onAfterRender = (_r, _s, camera, _g, material) => this.draw(k, m, camera, material)
      return m
    })
  }

  add(m: THREE.Mesh, kind: number): void { this.lists[kind].add(m) }
  remove(m: THREE.Mesh): void { for (const l of this.lists) l.delete(m) }

  upload(b: PackedBuffers): RawGeo {
    const gl = this.gl
    const buf = (d: ArrayBufferView): WebGLBuffer => {
      const x = gl.createBuffer()!
      gl.bindBuffer(gl.ARRAY_BUFFER, x)
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW)
      return x
    }
    const raw: RawGeo = { vbo: buf(b.geo), cbo: buf(b.col), lbo: b.lit ? buf(b.lit) : null, quads: b.quads, origin: b.origin, vaos: new Map() }
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    return raw
  }

  free(raw: RawGeo): void {
    const gl = this.gl
    for (const v of raw.vaos.values()) gl.deleteVertexArray(v)
    raw.vaos.clear()
    gl.deleteBuffer(raw.vbo)
    gl.deleteBuffer(raw.cbo)
    if (raw.lbo) gl.deleteBuffer(raw.lbo)
  }

  dispose(): void {
    for (const t of this.tiers.values()) this.gl.deleteBuffer(t.buf)
    this.tiers.clear()
    for (const p of this.proxies) p.removeFromParent()
    this.geo.dispose()
    for (const l of this.lists) l.clear()
  }

  // Todos los índices son 0,1,2,0,2,3...: un búfer por tamaño, para todas las mallas.
  private tier(quads: number): IndexTier {
    let n = 1024
    while (n < quads) n *= 2
    let t = this.tiers.get(n)
    if (!t) {
      const gl = this.gl, big = n * 4 > 65536
      const i = big ? new Uint32Array(n * 6) : new Uint16Array(n * 6)
      for (let q = 0, k = 0, v = 0; q < n; q++, v += 4) { i[k++] = v; i[k++] = v + 1; i[k++] = v + 2; i[k++] = v; i[k++] = v + 2; i[k++] = v + 3 }
      t = { buf: gl.createBuffer()!, type: big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, bytes: big ? 4 : 2 }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.buf)   // el VAO enlazado es ya el de la malla que lo pide
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, i, gl.STATIC_DRAW)
      this.tiers.set(n, t)
    }
    return t
  }

  private locsOf(p: WebGLProgram): Locs {
    let l = this.locs.get(p)
    if (!l) {
      const gl = this.gl
      l = {
        mv: gl.getUniformLocation(p, 'modelViewMatrix'), model: gl.getUniformLocation(p, 'modelMatrix'),
        position: gl.getAttribLocation(p, 'position'), palIdx: gl.getAttribLocation(p, 'palIdx'), uv: gl.getAttribLocation(p, 'uv'),
        color: gl.getAttribLocation(p, 'color'), lit: gl.getAttribLocation(p, 'lit'),
      }
      this.locs.set(p, l)
    }
    return l
  }

  private bind(raw: RawGeo, p: WebGLProgram, l: Locs): void {
    const gl = this.gl
    let v = raw.vaos.get(p)
    if (v) { gl.bindVertexArray(v); return }
    v = gl.createVertexArray()!
    raw.vaos.set(p, v)
    gl.bindVertexArray(v)
    const at = (loc: number, size: number, type: number, norm: boolean, stride: number, off: number): void => {
      if (loc < 0) return
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, size, type, norm, stride, off)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, raw.vbo)
    at(l.position, 4, gl.UNSIGNED_SHORT, false, 12, 0)
    at(l.palIdx, 1, gl.UNSIGNED_SHORT, false, 12, 6)
    at(l.uv, 2, gl.UNSIGNED_SHORT, true, 12, 8)
    gl.bindBuffer(gl.ARRAY_BUFFER, raw.cbo)
    at(l.color, 4, gl.UNSIGNED_BYTE, true, 0, 0)
    if (raw.lbo) { gl.bindBuffer(gl.ARRAY_BUFFER, raw.lbo); at(l.lit, 4, gl.UNSIGNED_BYTE, true, 0, 0) }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tier(raw.quads).buf)
  }

  private draw(kind: number, proxy: THREE.Mesh, camera: THREE.Camera, material: THREE.Material): void {
    const list = this.lists[kind]
    if (!list.size) return
    const cur = (this.renderer.properties.get(material) as { currentProgram?: { program: WebGLProgram } }).currentProgram
    if (!cur) return
    const gl = this.gl, p = cur.program, l = this.locsOf(p)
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
    const prev = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const mv = this.mv, mo = this.model
    for (let i = 0; i < 12; i++) mv[i] = v[i] * STEP
    mv[15] = 1
    mo[0] = mo[5] = mo[10] = STEP; mo[15] = 1
    for (const { m } of todo) {
      const raw = m.geometry.userData.raw as RawGeo, o = raw.origin, r = m.geometry.drawRange
      this.bind(raw, p, l)
      mv[12] = v[0] * o[0] + v[4] * o[1] + v[8] * o[2] + v[12]
      mv[13] = v[1] * o[0] + v[5] * o[1] + v[9] * o[2] + v[13]
      mv[14] = v[2] * o[0] + v[6] * o[1] + v[10] * o[2] + v[14]
      if (l.mv) gl.uniformMatrix4fv(l.mv, false, mv)
      if (l.model) { mo[12] = o[0]; mo[13] = o[1]; mo[14] = o[2]; gl.uniformMatrix4fv(l.model, false, mo) }
      const t = this.tier(raw.quads)
      gl.drawElements(gl.TRIANGLES, Math.min(r.count, raw.quads * 6 - r.start), t.type, r.start * t.bytes)
    }
    // Como lo dejó three, que recuerda lo último que puso y no lo repite.
    gl.bindVertexArray(prev)
    if (l.mv) gl.uniformMatrix4fv(l.mv, false, proxy.modelViewMatrix.elements)
    if (l.model) gl.uniformMatrix4fv(l.model, false, proxy.matrixWorld.elements)
  }
}
