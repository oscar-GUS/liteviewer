// Lectura del NBT según se descomprime.
//
// Antes se descomprimía el archivo entero y de ahí salía un árbol de objetos: con
// Space Valkyria (10,6 MB que son 662 MB de NBT) eran dos copias de esos 662 MB antes
// de tener un solo bloque. Aquí se pide la descompresión a trozos y solo se guarda en
// memoria el trozo en curso: los arrays de bloques se decodifican al vuelo y lo que
// el visor no usa se salta.

import { NbtReader, NbtValue } from './nbt'

/** Lo comprimido que se le da al descompresor de una vez. Poco, porque de cada trozo
 *  sale todo lo que contenga (hasta mil veces más si es aire). */
const IN_CHUNK = 16 * 1024
/** Tiempo seguido trabajando antes de ceder el hilo (sin worker, es el principal). */
const YIELD_MS = 40

export interface ReadHooks {
  /** De 0 a 1, según lo leído. */
  onProgress?: (f: number) => void
  signal?: AbortSignal
  /** En un worker no hace falta ceder el hilo (y cada pausa cuesta 4 ms). */
  noYield?: boolean
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

// Mismo criterio que decompressIfNeeded: por la cabecera, no por la extensión.
function formatOf(b: Uint8Array): 'gzip' | 'deflate' | null {
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return 'gzip'
  if (b.length >= 2 && b[0] === 0x78) return 'deflate'
  return null
}

export class NbtStream {
  private buf: Uint8Array = new Uint8Array(0)
  private off = 0
  private view: DataView<ArrayBufferLike> = new DataView(new ArrayBuffer(0))
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private fed = 0
  private got = 0     // bytes ya descomprimidos
  private total = 0   // los que saldrán, si se sabe
  private last = now()

  constructor(private readonly src: Uint8Array, private readonly hooks: ReadHooks = {}) {
    const format = formatOf(src)
    if (!format) { this.setBuf(src); this.fed = src.length; return }
    // Un gzip acaba con su tamaño sin comprimir. Lo leído del archivo no sirve para el
    // progreso: el final de una build enorme es casi todo aire y ocupa muy poco.
    if (format === 'gzip' && src.length > 18) {
      const n = new DataView(src.buffer, src.byteOffset, src.byteLength).getUint32(src.length - 4, true)
      if (n > src.length) this.total = n
    }
    const source = new ReadableStream<Uint8Array>({
      pull: (c) => {
        if (this.fed >= src.length) { c.close(); return }
        const end = Math.min(src.length, this.fed + IN_CHUNK)
        c.enqueue(src.subarray(this.fed, end))
        this.fed = end
      },
    })
    const inflate = new DecompressionStream(format) as unknown as TransformStream<Uint8Array, Uint8Array>
    this.reader = source.pipeThrough(inflate).getReader()
  }

  private setBuf(b: Uint8Array): void {
    this.buf = b
    this.off = 0
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  }

  get avail(): number { return this.buf.length - this.off }

  /** Suelta el descompresor aunque quede archivo por leer. */
  async close(): Promise<void> {
    const r = this.reader
    this.reader = null
    this.setBuf(new Uint8Array(0))
    try { await r?.cancel() } catch { /* ya estaba cerrado o con error */ }
  }

  // Un trozo más detrás de lo que queda sin leer. false = no hay más.
  private async more(): Promise<boolean> {
    if (this.hooks.signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    if (now() - this.last > YIELD_MS) {
      this.hooks.onProgress?.(this.total ? Math.min(1, this.got / this.total) : this.src.length ? this.fed / this.src.length : 1)
      if (!this.hooks.noYield) await new Promise<void>((r) => setTimeout(r, 0))
      this.last = now()
      if (this.hooks.signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    }
    if (!this.reader) return false
    const r = await this.reader.read()
    if (r.done || !r.value) return false
    this.got += r.value.length
    const left = this.avail
    if (!left) { this.setBuf(r.value); return true }
    const b = new Uint8Array(left + r.value.length)
    b.set(this.buf.subarray(this.off)); b.set(r.value, left)
    this.setBuf(b)
    return true
  }

  /** Espera a tener `n` bytes seguidos. */
  async need(n: number): Promise<void> {
    // Lo que falta se junta de una vez: con un trozo por vuelta, un array grande se
    // copiaría entero en cada una.
    if (this.avail >= n) return
    const parts: Uint8Array[] = [this.buf.subarray(this.off)]
    let have = this.avail
    while (have < n) {
      this.setBuf(new Uint8Array(0))
      if (!(await this.more())) throw new Error('El archivo está incompleto o dañado')
      parts.push(this.buf); have += this.buf.length
    }
    const b = new Uint8Array(have)
    let o = 0
    for (const p of parts) { b.set(p, o); o += p.length }
    this.setBuf(b)
  }

  async u8(): Promise<number> { if (this.avail < 1) await this.need(1); return this.buf[this.off++] }
  async i32(): Promise<number> { if (this.avail < 4) await this.need(4); const v = this.view.getInt32(this.off); this.off += 4; return v }

  /** Valor completo de un tag pequeño, con el mismo lector de siempre (nbt.ts). */
  async value(type: number): Promise<NbtValue> {
    for (let want = 256; ;) {
      try {
        const r = new NbtReader(this.buf, this.off)
        const v = r.payload(type)
        this.off = r.off
        return v
      } catch (e) {
        if (!(e instanceof RangeError)) throw e
        // Falta archivo por llegar: se espera a tener el doble y se vuelve a leer.
        want = Math.max(want, this.avail) * 2
        await this.atLeast(want)
      }
    }
  }

  // Como need(), pero si el archivo acaba antes se conforma con lo que quede (y se
  // queja si no ha llegado nada nuevo).
  private async atLeast(n: number): Promise<void> {
    const had = this.avail
    while (this.avail < n) if (!(await this.more())) break
    if (this.avail === had) throw new Error('El archivo está incompleto o dañado')
  }

  async str(): Promise<string> { return (await this.value(8)) as string }

  /** Pasa por `n` bytes en trozos seguidos, sin juntarlos: `fn` devuelve cuántos ha
   *  usado (los que sobren vuelven con los siguientes; `min`, los que necesita). */
  async bulk(n: number, min: number, fn: (b: Uint8Array, from: number, to: number) => number): Promise<void> {
    while (n > 0) {
      if (this.avail < Math.min(min, n)) await this.need(Math.min(min, n))
      const used = fn(this.buf, this.off, this.off + Math.min(n, this.avail))
      this.off += used; n -= used
    }
  }

  async skipBytes(n: number): Promise<void> {
    while (n > 0) {
      if (!this.avail) await this.need(1)
      const k = Math.min(n, this.avail)
      this.off += k; n -= k
    }
  }

  /** Salta el valor de un tag sin guardarlo. */
  async skip(type: number): Promise<void> {
    const fixed = FIXED[type]
    if (fixed) return this.skipBytes(fixed)
    if (type === 7) return this.skipBytes(await this.i32())
    if (type === 11) return this.skipBytes((await this.i32()) * 4)
    if (type === 12) return this.skipBytes((await this.i32()) * 8)
    if (type === 8) { if (this.avail < 2) await this.need(2); const n = this.view.getUint16(this.off); this.off += 2; return this.skipBytes(n) }
    if (type === 9) {
      const e = await this.u8(), n = await this.i32()
      if (FIXED[e]) return this.skipBytes(FIXED[e] * Math.max(0, n))
      for (let i = 0; i < n; i++) await this.skip(e)
      return
    }
    if (type === 10) { await this.compound((_k, t) => this.skip(t)); return }
    throw new Error(`NBT: tipo de tag desconocido (${type})`)
  }

  /** Recorre un compound: `fn` tiene que leer o saltarse el valor de cada clave. */
  async compound(fn: (key: string, type: number) => Promise<void>): Promise<void> {
    for (;;) {
      const t = await this.u8()
      if (t === 0) return
      await fn(await this.str(), t)
    }
  }

  /** Recorre una lista de compounds, uno a uno. Cualquier otra cosa la salta. */
  async list(type: number, fn: (v: NbtValue) => void): Promise<void> {
    if (type !== 9) return this.skip(type)
    const e = await this.u8(), n = await this.i32()
    for (let i = 0; i < n; i++) fn(await this.value(e))
  }

  /** Cabecera de la raíz. */
  async root(): Promise<void> {
    const type = await this.u8()
    if (type !== 10) throw new Error(`NBT: la raíz no es un compound (tipo ${type})`)
    await this.str()
  }
}

const FIXED: Record<number, number> = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 4, 6: 8 }
