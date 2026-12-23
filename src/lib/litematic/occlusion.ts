// Qué secciones de una build gigante quedan tapadas del todo por lo que hay delante. En
// una ciudad o por dentro de un edificio son casi todas: no hace falta dibujarlas.
//
// Después de cada frame se reduce su profundidad a 1/2, 1/8, 1/32 y 1/128 (en cada casilla, lo
// más lejano y lo más cercano) y se mira la caja de cada sección contra eso: si todo lo
// que ocupa en pantalla está por detrás de lo más lejano, está tapada. El resultado
// vuelve de la GPU sin esperarla, uno o dos frames después, y sirve para los siguientes.
//
// Para que la imagen sea siempre la entera:
// - Lo que no se ha mirado, lo que acaba de llegar y lo que asoma por el borde de la
//   pantalla cuenta como visible.
// - Con la cámara en marcha se exige que tape con margen: lo que puede destaparse por
//   paralaje mientras vuelve el resultado.
// - Con la cámara quieta se sigue mirando hasta que un resultado no destape nada (onStale
//   pide otro frame): la imagen parada es la misma que dibujándolo todo.

import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

const OUT_W = 256
const RING = 3
// Frames de recorrido de la cámara que se guardan para calcular el margen (más los que
// haya entre dos miradas), y cuánto más.
const TRAIL = 3, AHEAD = 1.5
// Si traer un resultado para el hilo más que esto (ms), no se mira en todos los frames.
// Pasa en Firefox con la GPU muy cargada: ahí la lectura espera a lo que haya en cola.
const SLOW_READ = 0.8, MAX_EVERY = 8
// Y si cuesta más de lo que se ahorra (de lejos casi todo asoma por algún lado), se deja de
// mirar este rato (ms).
const REST_MS = 3000

const VERT = `precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`

const reduce = (n: number, first: boolean) => `precision highp float;
precision highp sampler2D;
uniform sampler2D src;
uniform ivec2 size;
out vec4 o;
void main() {
  ivec2 b = ivec2(gl_FragCoord.xy) * ${n};
  vec2 r = vec2(0.0, 1.0);
  for (int y = 0; y < ${n}; y++) for (int x = 0; x < ${n}; x++) {
    vec2 d = texelFetch(src, min(b + ivec2(x, y), size - 1), 0).${first ? 'rr' : 'rg'};
    r = vec2(max(r.x, d.x), min(r.y, d.y));
  }
  o = vec4(r, 0.0, 1.0);
}`

const TEST_VERT = `precision highp float;
precision highp int;
precision highp sampler2D;
in vec3 a0; in vec3 b0; in vec3 a1; in vec3 b1; in vec3 a2; in vec3 b2; in vec3 a3; in vec3 b3;
uniform sampler2D l0;
uniform sampler2D l1;
uniform sampler2D l2;
uniform sampler2D l3;
uniform mat4 vp;
uniform vec2 px;
uniform vec4 par;    // proj[10], proj[14], píxeles por unidad a distancia 1, recorrido de la cámara
uniform float pad;
uniform float rows;
flat out vec4 vis;
float test(vec3 a, vec3 b) {
  if (b.x < a.x) return 1.0;
  a -= pad; b += pad;
  vec2 lo = vec2(1e9), hi = vec2(-1e9);
  float z = 1.0, w = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 p = vp * vec4((i & 1) == 0 ? a.x : b.x, (i & 2) == 0 ? a.y : b.y, (i & 4) == 0 ? a.z : b.z, 1.0);
    if (p.w <= 0.0 || p.z < -p.w) return 1.0;
    vec2 s = (p.xy / p.w * 0.5 + 0.5) * px;
    lo = min(lo, s); hi = max(hi, s);
    z = min(z, p.z / p.w * 0.5 + 0.5); w = max(w, p.w);
  }
  if (lo.x < 0.0 || lo.y < 0.0 || hi.x > px.x || hi.y > px.y) return 1.0;
  float d = 1.0;
  for (int it = 0; it < 2; it++) {
    ivec2 p0 = ivec2(max(lo - d, 0.0)), p1 = ivec2(min(hi + d, px - 1.0));
    int l = 0;
    for (; l < 4; l++) { ivec2 n = (p1 >> (1 + 2 * l)) - (p0 >> (1 + 2 * l)); if (n.x <= 4 && n.y <= 4) break; }
    if (l == 4) return 1.0;
    p0 >>= 1 + 2 * l; p1 >>= 1 + 2 * l;
    vec2 r = vec2(0.0, 1.0);
    for (int y = p0.y; y <= p1.y; y++) for (int x = p0.x; x <= p1.x; x++) {
      ivec2 q = ivec2(x, y);
      vec2 t = l == 0 ? texelFetch(l0, q, 0).rg : l == 1 ? texelFetch(l1, q, 0).rg : l == 2 ? texelFetch(l2, q, 0).rg : texelFetch(l3, q, 0).rg;
      r = vec2(max(r.x, t.x), min(r.y, t.y));
    }
    if (z <= r.x + 2e-7) return 1.0;
    if (par.w <= 0.0) return 0.0;
    // Lo que se mueve en pantalla lo de detrás respecto a lo de delante.
    d = 1.0 + par.w * par.z * max(0.0, (r.y * 2.0 - 1.0 + par.x) / par.y - 1.0 / w);
  }
  return 0.0;
}
void main() {
  vis = vec4(test(a0, b0), test(a1, b1), test(a2, b2), test(a3, b3));
  gl_Position = vec4((float(gl_VertexID % ${OUT_W}) + 0.5) / ${OUT_W}.0 * 2.0 - 1.0, (float(gl_VertexID / ${OUT_W}) + 0.5) / rows * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}`

const TEST_FRAG = `precision highp float;
flat in vec4 vis;
out vec4 o;
void main() { o = vis; }`

/** Reparte tramos seguidos de un espacio de `size`. */
export class Ranges {
  readonly free: [number, number][]
  constructor(readonly size: number) { this.free = [[0, size]] }

  take(len: number): number {
    for (let i = 0; i < this.free.length; i++) {
      const f = this.free[i]
      if (f[1] < len) continue
      const at = f[0]
      f[0] += len; f[1] -= len
      if (!f[1]) this.free.splice(i, 1)
      return at
    }
    return -1
  }

  give(start: number, len: number): void {
    const f = this.free
    let i = 0
    while (i < f.length && f[i][0] < start) i++
    f.splice(i, 0, [start, len])
    for (let k = Math.min(i, f.length - 2); k >= Math.max(0, i - 1); k--) if (f[k][0] + f[k][1] === f[k + 1][0]) { f[k][1] += f[k + 1][1]; f.splice(k + 1, 1) }
  }

  get empty(): boolean { return this.free.length === 1 && this.free[0][1] === this.size }
}

interface Pending { sync: WebGLSync; pbo: WebGLBuffer; n: number; pos: THREE.Vector3; reach: number; fresh: [number, number][] }

const _v = new THREE.Vector3()

export class Occlusion {
  /** Caja en el mundo de cada sección: x0, y0, z0, x1, y1, z1. */
  boxes = new Float32Array(6 << 12)
  /** 0 = tapada. */
  mask = new Uint8Array(1 << 12).fill(255)
  /** Lo que puede salirse la geometría de su caja (el vaivén de las hojas). */
  pad = 0.02
  /** Un resultado ha destapado algo que no se dibujó, y no hay otro frame en camino. */
  onStale?: () => void

  private ids = new Ranges(1 << 12)
  private readonly owners: ((() => void) | undefined)[] = []   // uno por cada cuatro
  private top = 0                          // ids en uso: de 0 a top
  private readonly gl: WebGL2RenderingContext
  private readonly quad = new FullScreenQuad()
  private readonly levels: THREE.WebGLRenderTarget[]
  private readonly reducers: THREE.RawShaderMaterial[]
  private readonly out = new THREE.WebGLRenderTarget(OUT_W, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private readonly test: THREE.RawShaderMaterial
  private readonly scene = new THREE.Scene()
  private readonly cam = new THREE.Camera()
  private readonly points: THREE.Points
  private attr!: THREE.InterleavedBuffer
  private readonly pending: Pending[] = []
  private readonly pbos: WebGLBuffer[] = []
  private readonly trail: THREE.Vector3[] = []
  private readonly from = new THREE.Vector3()   // la cámara del resultado que se usa
  private reach = 0
  private bytes = new Uint8Array(0)
  private owed = false                     // el último frame se ha quedado sin mirar
  private force = false                    // el siguiente se mira seguro
  private skipped = 0
  private readMs = 0                       // lo que tarda en traerse un resultado (media)
  private every = 1                        // se mira uno de cada tantos frames
  private raf = 0
  private restUntil = 0
  private seen = 0                         // resultados recogidos desde el último descanso

  static ok(renderer: THREE.WebGLRenderer): boolean {
    return renderer.extensions.has('EXT_color_buffer_float') && renderer.capabilities.maxVertexTextures > 4
  }

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
    const raw = (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    })
    this.levels = [0, 1, 2, 3].map(() => new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.FloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    }))
    this.reducers = [true, false].map((first) => raw(VERT, reduce(first ? 2 : 4, first), { src: { value: null }, size: { value: new THREE.Vector2() } }))
    this.test = raw(TEST_VERT, TEST_FRAG, {
      l0: { value: this.levels[0].texture }, l1: { value: this.levels[1].texture }, l2: { value: this.levels[2].texture }, l3: { value: this.levels[3].texture },
      vp: { value: new THREE.Matrix4() }, px: { value: new THREE.Vector2() }, par: { value: new THREE.Vector4() }, pad: { value: 0 }, rows: { value: 1 },
    })
    this.points = new THREE.Points(new THREE.BufferGeometry(), this.test)
    this.points.frustumCulled = false
    this.scene.add(this.points)
    this.makeAttr()
  }

  /** Lo que ocupa en la GPU, sin contar los niveles (unos cientos de KB). */
  get gpuBytes(): number { return this.boxes.byteLength + this.out.width * this.out.height * 4 }

  private makeAttr(): void {
    const g = new THREE.BufferGeometry()
    this.attr = new THREE.InterleavedBuffer(this.boxes, 24)
    this.attr.setUsage(THREE.DynamicDrawUsage)
    for (let i = 0; i < 4; i++) {
      g.setAttribute('a' + i, new THREE.InterleavedBufferAttribute(this.attr, 3, i * 6))
      g.setAttribute('b' + i, new THREE.InterleavedBufferAttribute(this.attr, 3, i * 6 + 3))
    }
    this.points.geometry.dispose()
    this.points.geometry = g
  }

  /** Sitio para `n` secciones seguidas: el índice de la primera. Rellena `boxes` y llama a `put`. */
  take(n: number): number {
    // De cuatro en cuatro: cada punto mira cuatro cajas.
    const len = (n + 3) & ~3
    let at = this.ids.take(len)
    if (at < 0) {
      let size = this.ids.size
      const old = size
      while (size < old + len) size *= 2
      const ids = new Ranges(size)
      ids.free.length = 0
      ids.free.push(...this.ids.free)
      ids.give(old, size - old)
      this.ids = ids
      const b = new Float32Array(size * 6), m = new Uint8Array(size).fill(255)
      b.set(this.boxes); m.set(this.mask)
      this.boxes = b; this.mask = m
      this.makeAttr()
      at = this.ids.take(len)
    }
    this.top = Math.max(this.top, at + len)
    this.boxes.fill(0, at * 6, (at + len) * 6)
    for (let i = at + n; i < at + len; i++) { this.boxes[i * 6] = 1; this.boxes[i * 6 + 3] = -1 }
    this.show(at, len)
    return at
  }

  /** A quién avisar cuando alguna de esas secciones pase de tapada a visible o al revés. */
  own(at: number, n: number, changed: () => void): void {
    for (let i = at >> 2; i < (at + n + 3) >> 2; i++) this.owners[i] = changed
  }

  put(at: number, n: number): void {
    this.attr.addUpdateRange(at * 6, ((n + 3) & ~3) * 6)
    this.attr.needsUpdate = true
  }

  give(at: number, n: number): void {
    const len = (n + 3) & ~3
    for (let i = at; i < at + len; i++) { this.boxes[i * 6] = 1; this.boxes[i * 6 + 3] = -1 }
    this.put(at, len)
    for (let i = at >> 2; i < (at + len) >> 2; i++) this.owners[i] = undefined
    this.ids.give(at, len)
  }

  /** Esas secciones cuentan como visibles hasta que se vuelvan a mirar. */
  show(at: number, n: number): void {
    for (let i = at; i < at + n; i++) if (!this.mask[i]) { this.mask[i] = 255; this.owners[i >> 2]?.() }
    for (const p of this.pending) p.fresh.push([at, n])
  }

  /** Todas visibles hasta que se vuelvan a mirar. */
  reset(): void { this.show(0, this.mask.length) }

  /**
   * Antes de dibujar un frame con la cámara en `cam`: recoge lo que haya vuelto. `far`: hasta
   * dónde llega la escena. false: en este frame no compensa, se dibuja todo.
   */
  begin(cam: THREE.Camera, far: number): boolean {
    if (this.restUntil) {
      if (performance.now() < this.restUntil) return false
      this.restUntil = this.seen = 0
      this.trail.length = 0
      this.reset()
    }
    this.poll()
    _v.setFromMatrixPosition(cam.matrixWorld)
    // Un salto de cámara (otra vista): lo de antes no vale.
    if (_v.distanceTo(this.from) > this.reach * 4 + 2 + far * 0.02) { this.reset(); this.trail.length = 0; this.from.copy(_v) }
    return true
  }

  /** Lo que se ha ahorrado en el último frame (ms), para ver si compensa. */
  saved(ms: number): void {
    if (this.seen < 3 || this.readMs < SLOW_READ || ms > this.readMs / this.every) return
    this.restUntil = performance.now() + REST_MS
    this.owed = this.force = false
  }

  // Recoge los resultados que hayan llegado. true: el último destapa algo que estaba
  // tapado (o hay un frame sin mirar), y hay que pintar otra vez.
  private poll(): boolean {
    const gl = this.gl
    let last = -1
    for (let i = 0; i < this.pending.length; i++) {
      const s = gl.clientWaitSync(this.pending[i].sync, 0, 0)
      if (s !== gl.ALREADY_SIGNALED && s !== gl.CONDITION_SATISFIED) break
      last = i
    }
    if (last < 0) return this.force = this.owed && !this.pending.length
    let stale = false
    const done = this.pending.splice(0, last + 1)
    const p = done[last]
    for (const d of done) { gl.deleteSync(d.sync); this.pbos.push(d.pbo) }
    if (this.bytes.length < p.n) this.bytes = new Uint8Array(this.mask.length)
    const t = performance.now()
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, p.pbo)
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.bytes, 0, p.n)
    this.readMs += (performance.now() - t - this.readMs) * 0.2
    this.every = this.readMs > SLOW_READ * 4 ? MAX_EVERY : this.readMs > SLOW_READ ? 2 : 1
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    const b = this.bytes, m = this.mask
    for (const [at, n] of p.fresh) b.fill(255, at, Math.min(at + n, p.n))
    for (let i = 0; i < p.n; i++) {
      if (!b[i] === !m[i]) continue
      if (b[i]) stale = true
      m[i] = b[i]
      this.owners[i >> 2]?.()
    }
    this.from.copy(p.pos)
    this.reach = p.reach
    this.seen++
    return stale && !this.restUntil
  }

  /** Mira todas las secciones contra la profundidad del frame recién pintado con `cam`. */
  run(depth: THREE.Texture, w: number, h: number, cam: THREE.PerspectiveCamera): void {
    const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld)
    this.trail.push(pos)
    while (this.trail.length > TRAIL + this.every) this.trail.shift()
    if (!this.top) return
    if (this.pending.length >= RING || (!this.force && ++this.skipped < this.every)) { this.owed = true; this.wait(); return }
    this.owed = this.force = false
    this.skipped = 0
    let reach = 0
    for (let i = 1; i < this.trail.length; i++) reach += this.trail[i].distanceTo(this.trail[i - 1])
    reach *= AHEAD

    const r = this.renderer, gl = this.gl
    const prevRT = r.getRenderTarget(), prevAuto = r.autoClear
    r.autoClear = false
    let src = depth, sw = w, sh = h
    for (let i = 0; i < 4; i++) {
      const t = this.levels[i], m = this.reducers[i ? 1 : 0], k = i ? 4 : 2
      t.setSize(Math.ceil(sw / k), Math.ceil(sh / k))
      m.uniforms.src.value = src
      m.uniforms.size.value.set(sw, sh)
      m.uniformsNeedUpdate = true
      this.quad.material = m
      r.setRenderTarget(t)
      this.quad.render(r)
      src = t.texture; sw = t.width; sh = t.height
    }
    const n = this.top, points = n / 4, rows = Math.ceil(points / OUT_W)
    if (this.out.height < rows) this.out.setSize(OUT_W, Math.ceil(this.mask.length / 4 / OUT_W))
    const u = this.test.uniforms, p = cam.projectionMatrix.elements
    u.vp.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    u.px.value.set(w, h)
    u.par.value.set(p[10], p[14], Math.max(p[0] * w, p[5] * h) / 2, reach)
    u.pad.value = this.pad
    u.rows.value = this.out.height
    this.points.geometry.setDrawRange(0, points)
    r.setRenderTarget(this.out)
    r.render(this.scene, this.cam)
    const pbo = this.pbos.pop() ?? gl.createBuffer()!
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo)
    const bytes = rows * OUT_W * 4
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
    gl.readPixels(0, 0, OUT_W, rows, gl.RGBA, gl.UNSIGNED_BYTE, 0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    r.setRenderTarget(prevRT)
    r.autoClear = prevAuto
    if (!sync) { this.pbos.push(pbo); return }
    gl.flush()
    this.pending.push({ sync, pbo, n, pos, reach, fresh: [] })
    this.wait()
  }

  // Con la escena parada nadie llama a begin: se mira aquí si ha llegado el resultado.
  private wait(): void {
    if (this.raf || (!this.pending.length && !this.owed)) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      if (this.poll()) this.onStale?.()
      this.wait()
    })
  }

  dispose(): void {
    const gl = this.gl
    cancelAnimationFrame(this.raf)
    for (const p of this.pending) { gl.deleteSync(p.sync); gl.deleteBuffer(p.pbo) }
    for (const b of this.pbos) gl.deleteBuffer(b)
    this.pending.length = this.pbos.length = 0
    for (const t of [...this.levels, this.out]) t.dispose()
    for (const m of [...this.reducers, this.test]) m.dispose()
    this.quad.dispose()
    this.points.geometry.dispose()
  }
}

/**
 * Un frame en una textura propia, con antialias y con su profundidad a mano: la del lienzo
 * no se puede leer (en Firefox, de ninguna forma). `show` lo lleva al lienzo tal cual.
 */
export class Offscreen {
  rt: THREE.WebGLRenderTarget | null = null
  private readonly quad = new FullScreenQuad(new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    fragmentShader: `precision highp float;
uniform sampler2D src;
out vec4 o;
void main() { o = texelFetch(src, ivec2(gl_FragCoord.xy), 0); }`,
    uniforms: { src: { value: null } },
  }))

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  target(): THREE.WebGLRenderTarget {
    const c = this.renderer.domElement
    if (!this.rt) {
      const gl = this.renderer.getContext()
      this.rt = new THREE.WebGLRenderTarget(c.width, c.height, {
        samples: gl.getContextAttributes()?.antialias ? 4 : 0, depthTexture: depthTexture(c.width, c.height),
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      })
      this.rt.texture.name = 'Visor.frame'
    }
    if (this.rt.width !== c.width || this.rt.height !== c.height) this.rt.setSize(c.width, c.height)
    return this.rt
  }

  show(): void {
    const r = this.renderer, m = this.quad.material as THREE.RawShaderMaterial, auto = r.autoClear
    m.uniforms.src.value = this.rt!.texture
    r.autoClear = false
    r.setRenderTarget(null)
    this.quad.render(r)
    r.autoClear = auto
  }

  dispose(): void {
    this.rt?.depthTexture?.dispose()
    this.rt?.dispose()
    this.rt = null
    ;(this.quad.material as THREE.Material).dispose()
    this.quad.dispose()
  }
}

/** Profundidad de 24 bits, como la del lienzo, que se puede leer en un shader. */
export function depthTexture(w: number, h: number): THREE.DepthTexture {
  const t = new THREE.DepthTexture(w, h, THREE.UnsignedIntType)
  t.format = THREE.DepthFormat
  t.minFilter = t.magFilter = THREE.NearestFilter
  return t
}
