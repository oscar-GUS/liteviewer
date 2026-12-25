// Punto de entrada único de parseo: detecta el formato y devuelve el modelo común.
//
// Los archivos grandes se leen en un worker (parseWorker.ts): el hilo principal solo
// recibe el modelo hecho, y la página no se para mientras tanto.

import { NbtStream, ReadHooks } from './nbtStream'
import { LitematicReader } from './parseLitematic'
import { SchemReader } from './parseSchem'
import { SchematicModel } from './types'
import { BlockGrid, BlockGridData } from './blockGrid'

export interface ParseOptions {
  /** De 0 a 1, según lo leído del archivo. */
  onProgress?: (f: number) => void
  /** Al abortar, la lectura se corta y la promesa falla con un AbortError. */
  signal?: AbortSignal
}

// Por debajo de esto (comprimido) se lee aquí mismo: arrancar el worker cuesta más
// que leerlo.
const WORKER_MIN_BYTES = 256 * 1024

export async function parseSchematicFile(file: File, opts: ParseOptions = {}): Promise<SchematicModel> {
  return parseSchematicBuffer(await file.arrayBuffer(), file.name, opts)
}

export async function parseSchematicBuffer(buf: ArrayBuffer, fileName: string, opts: ParseOptions = {}): Promise<SchematicModel> {
  if (buf.byteLength >= WORKER_MIN_BYTES && typeof Worker !== 'undefined') {
    const w = await inWorker(buf, fileName, opts)
    if (w) return w
  }
  return readSchematic(new Uint8Array(buf), fileName, opts)
}

/** Lee el archivo en este hilo (es lo que hace el worker). */
export async function readSchematic(bytes: Uint8Array, fileName: string, hooks: ReadHooks = {}): Promise<SchematicModel> {
  const lower = fileName.toLowerCase()
  const lite = new LitematicReader(), schem = new SchemReader()
  // Con dos pasadas (ver abajo), la primera casi no hace nada: un tercio del progreso.
  let shown = 0
  const progress = (first: boolean, f: number) => {
    const v = !first ? 0.35 + 0.65 * f : lite.late || schem.late ? 0.35 * f : f
    if (v > shown) hooks.onProgress?.(shown = v)
  }
  const pass = async (first: boolean) => {
    const s = new NbtStream(bytes, { ...hooks, onProgress: hooks.onProgress && ((f) => progress(first, f)) })
    try {
      await s.root()
      await s.compound(async (key, type) => {
        if (key === 'Regions' && !lower.endsWith('.schem')) return lite.readRegions(s, type)
        if (key === 'Metadata' && type === 10 && first && !lower.endsWith('.schem')) {
          // De qué formato es aún no se sabe: los dos guardan ahí el nombre y el autor.
          const m = await s.value(type)
          lite.metadata(m); schem.metadata(m)
          return
        }
        if (lower.endsWith('.litematic') || !(await schem.key(s, key, type))) await s.skip(type)
      })
    } finally { await s.close() }
  }
  await pass(true)
  // Bloques antes que sus medidas o su paleta: el archivo entero otra vez, ya sabiéndolas.
  if (lite.again || schem.again) { lite.startSecondPass(); schem.startSecondPass(); await pass(false) }

  if (lower.endsWith('.litematic')) return lite.finish()
  if (lower.endsWith('.schem')) return schem.finish()

  // Extensión desconocida: deducir por contenido
  if (lite.found) return lite.finish()
  if (schem.found) return schem.finish()
  throw new Error('Formato no reconocido (se esperaba .litematic o .schem)')
}

export type ParseWorkerIn = { buf: ArrayBuffer; fileName: string }
export type ParseWorkerOut =
  | { type: 'progress'; f: number }
  | { type: 'model'; model: Omit<SchematicModel, 'blocks'> & { blocks: BlockGridData } }
  | { type: 'error'; message: string }

// null = el worker no ha podido arrancar (sin permisos, sin red): se lee aquí.
function inWorker(buf: ArrayBuffer, fileName: string, opts: ParseOptions): Promise<SchematicModel | null> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try { w = new Worker(new URL('./parseWorker', import.meta.url)) } catch { resolve(null); return }
    let started = false
    const end = () => { w.terminate(); opts.signal?.removeEventListener('abort', abort) }
    const abort = () => { end(); reject(new DOMException('Cancelado', 'AbortError')) }
    if (opts.signal?.aborted) { abort(); return }
    opts.signal?.addEventListener('abort', abort)
    w.onmessage = (e: MessageEvent<ParseWorkerOut>) => {
      const m = e.data
      started = true
      if (m.type === 'progress') { opts.onProgress?.(m.f); return }
      end()
      if (m.type === 'error') reject(new Error(m.message))
      else resolve({ ...m.model, blocks: BlockGrid.revive(m.model.blocks) })
    }
    w.onerror = (e) => {
      e.preventDefault?.()
      end()
      if (started) reject(new Error(e.message || 'No se pudo leer el archivo'))
      else resolve(null)
    }
    // El archivo se copia (no se transfiere): quien llama puede volver a usarlo.
    w.postMessage({ buf, fileName } satisfies ParseWorkerIn)
  })
}
