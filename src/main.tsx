import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setAssetBase } from '@/lib/litematic/assets'
import './index.css'
import VisorLocal, { IDIOMA } from './VisorLocal'

// Con ?lang=en, el <html> y el título también en inglés (ver VisorLocal).
if (IDIOMA === 'en') {
  document.documentElement.lang = 'en'
  document.title = 'Lite Viewer — MineLite'
  document.querySelector('meta[name="description"]')?.setAttribute('content',
    'View your Minecraft schematics (.litematic / .schem) in 3D without uploading them anywhere.')
}

// Los assets (atlas, models, entity-atlas…) van junto al app; con `base: './'`
// se sirven en la misma subruta que la página (p. ej. /liteviewer/ en Pages).
setAssetBase(import.meta.env.BASE_URL)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VisorLocal />
  </StrictMode>,
)
