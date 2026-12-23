// Web Worker: lee un .litematic o .schem fuera del hilo principal (ver parse.ts) y
// devuelve el modelo, con las páginas de bloques transferidas.

import { readSchematic, ParseWorkerIn, ParseWorkerOut } from './parse'

const post = (m: ParseWorkerOut, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)

self.addEventListener('message', async (e: MessageEvent<ParseWorkerIn>) => {
  try {
    const model = await readSchematic(new Uint8Array(e.data.buf), e.data.fileName, {
      noYield: true,
      onProgress: (f) => post({ type: 'progress', f }),
    })
    const blocks = model.blocks.toData()
    post({ type: 'model', model: { ...model, blocks } }, [...blocks.pages, blocks.meta.buffer as ArrayBuffer])
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
})
