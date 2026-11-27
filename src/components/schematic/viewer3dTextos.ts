// Textos del visor 3D (Viewer3D) en español e inglés.
//
// Van aquí y no en messages/ porque Viewer3D se copia tal cual al Lite Viewer
// (tools/sync-liteviewer.mjs, junto con este fichero), que es una app de Vite sin
// next-intl ni Next. Por eso este módulo solo importa de lib/litematic, que
// también se copia al Lite Viewer.
//
// MineLite pasa el idioma a Viewer3D con la prop `idioma` (LitematicViewer, con
// useLocale). El Lite Viewer la saca de ?lang=en (VisorLocal.tsx, en su repo), que
// pone /en/herramientas/visor-schematic; sin el parámetro sale en español.
//
// Los nombres de bloque y la lista de materiales (copiar y CSV) también van por
// idioma: en español son las funciones de lib/litematic tal cual, así que el
// español no cambia; en inglés, displayNameEn y las versiones de aquí abajo. Las
// propiedades y el momento del día siguen saliendo en español de lib/litematic.

import { displayName } from '@/lib/litematic/blockNames'
import { displayNameEn } from '@/lib/litematic/blockNamesEn'
import { formatStacks, materialsToCsv, materialsToText, type MaterialEntry } from '@/lib/litematic/materials'
import { momentoDelDia } from '@/lib/litematic/showcase'

export type IdiomaVisor = 'es' | 'en'

const es = {
  // Para toLocaleString: separador de miles y decimales.
  locale: 'es-ES',

  // ── Vistas planas ──
  ortoNombre: { top: 'Arriba', north: 'Norte', east: 'Este', south: 'Sur', west: 'Oeste', bottom: 'Abajo' } as Record<string, string>,
  ortoAria: { top: 'Vista desde arriba', north: 'Vista desde el norte', east: 'Vista desde el este', south: 'Vista desde el sur', west: 'Vista desde el oeste', bottom: 'Vista desde abajo' } as Record<string, string>,
  // En la barra, una letra (Arriba y Abajo serían dos "A": Ar y Ab).
  ortoCorto: { top: 'Ar', north: 'N', east: 'E', south: 'S', west: 'O', bottom: 'Ab' } as Record<string, string>,

  // ── Cortes ──
  ejes: { x: 'Ancho', y: 'Alto', z: 'Largo' },
  desde: (eje: string) => `${eje}: desde`,
  hasta: (eje: string) => `${eje}: hasta`,
  cortes: 'Cortes',
  abrirCortes: 'Abrir los cortes',
  minimizarCortes: 'Minimizar los cortes',
  abrir: 'Abrir',
  minimizar: 'Minimizar',
  quitarCortes: 'Quitar cortes',

  // ── Materiales ──
  alcance: { todo: 'Todo', capa: 'Esta capa', corte: 'Corte actual' },
  dondeCapa: (n: number, total: number) => `capa ${n} de ${total}`,
  dondeCorte: 'corte actual',
  // Recta de la regla de medir (SchematicViewer.etiquetaMedida).
  medida: (n: number) => `${n.toLocaleString('es-ES', { maximumFractionDigits: 1 })} bloques`,
  materialesDe: (nombre: string, donde: string) => `Materiales de ${nombre || 'la build'}${donde ? ` (${donde})` : ''}`,
  // Nombre del CSV: <build>-<sufijo>.csv
  csvCapa: (n: number) => `capa-${n}`,
  csvCorte: 'corte',
  csvMateriales: 'materiales',
  materiales: 'Materiales',
  demasiadoGrandeTitulo: 'Demasiado grande para verla en 3D.',
  demasiadoGrandeTexto: (bloques: string) => `El navegador no puede dibujar ${bloques} bloques, pero aquí tienes todo lo que lleva.`,
  copiarTitulo: 'Copiar la lista (Piedra: 3 stacks + 12) para pegarla en un bloc de notas o en Discord',
  // Nombre de un bloque o ítem ("minecraft:oak_log" o "oak_log").
  nombre: displayName,
  // "3 stacks + 12", "2 stacks de 16 + 5", "1 shulker + 4 stacks".
  stacks: formatStacks,
  // Lista para copiar y CSV. Las entradas llegan ya con el nombre en este idioma.
  listaTexto: materialsToText,
  csv: materialsToCsv,
  copiado: 'Copiado',
  noSePudo: 'No se pudo',
  copiar: 'Copiar',
  csvTitulo: 'Descargar la lista en CSV (se abre con Excel o Google Sheets)',
  csvAria: 'Descargar CSV',
  abrirMateriales: 'Abrir los materiales',
  minimizarMateriales: 'Minimizar los materiales',
  materialesDeAria: 'Materiales de',
  sinCorte: 'No hay corte: es lo mismo que Todo',
  capaDeTotal: (n: number, total: number) => `Capa ${n} de ${total}`,
  bloquesTipos: (bloques: string, n: number, tipos: number) => `${bloques} bloques · ${tipos} ${tipos === 1 ? 'tipo' : 'tipos'}`,
  corteSufijo: ' · corte',
  preparados: (hechos: number, total: number) => `${hechos} / ${total} preparados`,
  desmarcarTodo: 'Desmarcar todo',
  resaltado: 'Resaltado: ',
  quitar: 'Quitar',
  capaVacia: 'Esta capa no lleva nada que colocar.',
  nadaQueColocar: 'Aquí no hay nada que colocar.',
  preparadoAria: (nombre: string) => `Preparado: ${nombre}`,
  quitarResaltado: 'Quitar el resaltado',
  resaltarDonde: 'Resaltar dónde va',

  // ── Inventario y bloque seleccionado ──
  inventarioResumen: (items: string, n: number, huecos: number) => `${items} ítems · ${huecos} ${huecos === 1 ? 'hueco' : 'huecos'}`,
  bloqueados: (n: number) => ` · ${n} bloqueados`,
  bloqueado: 'Bloqueado',
  cerrar: 'Cerrar',
  vacio: '(vacío)',
  coordenadas: 'Coordenadas desde la esquina del schematic',
  capaMinus: (n: number) => `capa ${n}`,
  inventarioItems: (items: string) => `Inventario · ${items} ítems`,
  frente: 'Frente',
  detras: 'Detrás',
  medirDistancia: 'Medir distancia',
  tocaOtro: 'Ahora toca el otro bloque.',
  hastaBloque: 'Hasta',
  bloquesSufijo: ' bloques',
  enLineaRecta: (d: string) => `${d} en línea recta`,
  terminarMedir: 'Terminar de medir',
  cancelar: 'Cancelar',

  // ── Ayuda ──
  ayuda: {
    aria: 'Cómo mover el visor',
    titulo: 'Cómo moverte',
    cerrar: 'Cerrar la ayuda',
    unDedo: 'Un dedo',
    girarCentro: 'Girar alrededor del centro de la build',
    desplazar: 'Desplazar',
    dosDedos: 'Dos dedos',
    acercarAlejarDesplazar: 'Acercar, alejar y desplazar',
    dobleToque: 'Doble toque',
    acercarteBloque: 'Acercarte a un bloque',
    unToque: 'Un toque',
    queBloque: 'Ver qué bloque es',
    arrastrar: 'Arrastrar',
    mirarAlrededor: 'Mirar alrededor, sin moverte',
    botonDerecho: 'Botón derecho',
    centralO: 'Central o',
    mayusDerecho: 'Mayús + derecho',
    rueda: 'Rueda',
    acercarCursor: 'Acercar y alejar hacia el cursor',
    dobleClic: 'Doble clic',
    clic: 'Clic',
    atajos: 'Atajos',
    o: 'o',
    subirBajarCapa: 'Subir o bajar una capa (la del corte de altura, o la de capa a capa)',
    vistas: 'Vista libre, isométrica y plana',
    reajustarCamara: 'Reajustar la cámara',
    hacerFoto: 'Hacer una foto',
    abrirCerrar: 'Abrir o cerrar esta ayuda',
    vueloDesc: 'Encendido de serie (se apaga con su botón): WASD te mueve y Espacio y Mayús suben y bajan',
    entendido: 'Entendido',
  },

  // ── Capa a capa ──
  capaACapa: 'Capa a capa',
  capaACapaDesc: 'Capa a capa: una capa entera, la de debajo en fantasma y lo de arriba oculto',
  bajarCapa: 'Bajar una capa',
  subirCapa: 'Subir una capa',
  capa: 'Capa',
  capaCampo: (total: number) => `Capa, de 1 a ${total}`,
  salirCapas: 'Salir de capa a capa',
  capaHecha: 'Capa hecha',
  capasHechasDe: (hechas: number, total: number) => `${hechas} de ${total} capas hechas`,
  capasHechas: 'Capas hechas',

  // ── Brújula ──
  brujula: 'Brújula: dónde quedan el norte, el este, el sur y el oeste',
  brujulaLetras: ['N', 'E', 'S', 'O'],

  // ── Ajustes de vista ──
  guardando: 'Guardando…',
  hacerFoto: 'Hacer foto',
  fotoPngSoloBuild: 'PNG con fondo transparente, solo la build',
  fotoJpgAtardecer: 'JPG con el cielo del atardecer',
  fotoJpgCielo: 'JPG con el cielo de Minecraft',
  fotoJpgFondo: 'JPG con el fondo que has puesto',
  fotoPng: 'PNG con fondo transparente',
  fondo: 'Fondo',
  fondoExhibicion: 'En el modo exhibición se ve el cielo del atardecer; tu fondo vuelve al salir.',
  fondoVistaNormal: 'Fondo de la vista normal',
  fondos: { cielo: 'Cielo de Minecraft', color: 'Color', imagen: 'Imagen', ninguno: 'Sin fondo' },
  cieloDesc: 'El de día del juego, con su sol y sus nubes.',
  sinFondoDesc: 'La foto sale en PNG transparente: solo la build, sin suelo ni cielo.',
  colorFondo: 'Color de fondo',
  deSerie: 'El de serie',
  volverColorSerie: 'Volver al color de serie',
  imagenFondo: 'Imagen de fondo',
  imagenPuesta: 'Puesta. Pulsa para cambiarla',
  imagenNinguna: 'Ninguna. Pulsa para elegir una',
  quitarImagen: 'Quitar la imagen de fondo',
  suelo: 'Suelo',
  sueloSombra: 'Césped bajo la build, con su sombra',
  sueloDesc: 'Césped bajo la build',
  texturas: 'Texturas',
  cargandoTexturas: 'Cargando las texturas…',
  rtDesc: 'Texturas de RexxStone: la redstone se lee mejor',
  hojas: 'Hojas',
  rapidas: 'Rápidas',
  detalladas: 'Detalladas',
  hojasBloqueadas: 'Esta build tiene demasiadas hojas para verlas detalladas: no cabría entera.',
  hojasRapidas: 'Opacas: más ligeras en builds grandes.',
  hojasDetalladas: 'Con huecos, como en el juego: más pesadas en builds grandes.',

  // ── Barra ──
  vistasPlanas: 'Vistas planas',
  girar90Titulo: 'Girar la vista 90°',
  girar90: 'Girar 90°',
  reencuadrar: 'Volver a encuadrar la build (R)',
  reajustar: 'Reajustar',
  quitarVuelo: 'Quitar el vuelo',
  vueloTitulo: 'Volar con WASD: las teclas te mueven y el ratón mira (izquierdo) y gira (derecho)',
  vueloWasd: 'Vuelo WASD',
  exhibicionTitulo: 'Modo exhibición: la build al atardecer, con sombras largas, luces y agua que refleja el cielo. El play de al lado la hace girar',
  exhibicion: 'Modo exhibición',
  hacerGirar: 'Hacer girar la build',
  pausarGiro: 'Pausar el giro',
  ayudaAtajos: 'Ayuda y atajos',
  vista: 'Vista',
  vistaLibreTitulo: 'Vista libre (1)',
  vistaIsoTitulo: 'Vista isométrica (2)',
  vistaOrtoTitulo: 'Vistas planas: desde arriba, norte, este, sur, oeste y abajo (3)',
  libre: 'Libre',
  iso: 'Iso',
  orto: 'Orto',
  masOpciones: 'Más opciones',
  ajustesVista: 'Ajustes de vista',
  salirPantallaCompleta: 'Salir de pantalla completa',
  pantallaCompleta: 'Pantalla completa',
  cerrarAmpliado: 'Cerrar el visor ampliado',

  // ── Lienzo y avisos ──
  grandeTitulo: 'Build demasiado grande para previsualizar en 3D',
  grandeTexto: (bloques: string) => `${bloques} bloques. Su lista de materiales sí se puede ver.`,
  construyendo: 'Construyendo modelo…',
  truncadaCorta: 'Build demasiado grande: faltan caras.',
  truncadaCortaMas: ' En el visor ampliado, los cortes la enseñan por partes.',
  truncada: 'La build es demasiado grande para dibujarla entera y faltan caras. Con los cortes puedes ver cada parte entera.',
  clicExplorar: 'Haz clic para explorar en 3D',
  tocaExplorar: 'Toca para explorar en 3D',
  explorar3d: 'Explorar la build en 3D',
  horaDelDia: 'Hora del día',
  momento: momentoDelDia,
  velocidadVuelo: 'Velocidad de vuelo',
  // Aviso de las teclas del vuelo: «WASD moverte · Espacio / Mayús subir y bajar · …»
  pista: {
    moverte: 'moverte',
    espacioMayus: 'Espacio / Mayús',
    subirBajar: 'subir y bajar',
    izquierdo: 'Izquierdo',
    mirar: 'mirar',
    derecho: 'Derecho',
    girar: 'girar',
  },
  preparandoExhibicion: 'Preparando exhibición…',
  sueltaArchivo: 'Suelta el archivo para abrirlo',
}

export type TextosVisor = typeof es

// formatStacks dice "2 stacks de 16 + 5" para lo que se apila de 16; en inglés, "of".
function stacksEn(n: number, stack = 64): string {
  return formatStacks(n, stack).replace(` de ${stack}`, ` of ${stack}`)
}

// El mismo CSV que materialsToCsv, con cabeceras en inglés y separado por comas
// (el Excel en inglés separa por comas, no por punto y coma). Con BOM igual.
function csvEn(entries: MaterialEntry[], checked?: Set<string>): string {
  const q = (s: string) => /[,;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const head = ['Material', 'ID', 'Count', 'Stacks', 'Remainder', 'Per Stack', ...(checked ? ['Done'] : [])]
  const rows = entries.map((m) => {
    const st = m.stack > 1 ? Math.floor(m.count / m.stack) : 0
    const rest = m.stack > 1 ? m.count % m.stack : m.count
    return [q(m.name), `minecraft:${m.key}`, m.count, st, rest, m.stack, ...(checked ? [checked.has(m.key) ? 'yes' : 'no'] : [])].join(',')
  })
  return '﻿' + [head.join(','), ...rows].join('\r\n') + '\r\n'
}

const en: TextosVisor = {
  locale: 'en-US',

  ortoNombre: { top: 'Top', north: 'North', east: 'East', south: 'South', west: 'West', bottom: 'Bottom' },
  ortoAria: { top: 'View from above', north: 'View from the north', east: 'View from the east', south: 'View from the south', west: 'View from the west', bottom: 'View from below' },
  ortoCorto: { top: 'T', north: 'N', east: 'E', south: 'S', west: 'W', bottom: 'B' },

  ejes: { x: 'Width', y: 'Height', z: 'Length' },
  desde: (eje: string) => `${eje}: from`,
  hasta: (eje: string) => `${eje}: to`,
  cortes: 'Slices',
  abrirCortes: 'Expand slices',
  minimizarCortes: 'Minimize slices',
  abrir: 'Expand',
  minimizar: 'Minimize',
  quitarCortes: 'Clear Slices',

  alcance: { todo: 'All', capa: 'This layer', corte: 'Current slice' },
  dondeCapa: (n: number, total: number) => `layer ${n} of ${total}`,
  dondeCorte: 'current slice',
  medida: (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} blocks`,
  materialesDe: (nombre: string, donde: string) => `Materials for ${nombre || 'the build'}${donde ? ` (${donde})` : ''}`,
  csvCapa: (n: number) => `layer-${n}`,
  csvCorte: 'slice',
  csvMateriales: 'materials',
  materiales: 'Materials',
  demasiadoGrandeTitulo: 'Too big to view in 3D.',
  demasiadoGrandeTexto: (bloques: string) => `Your browser can't render ${bloques} blocks, but here's everything it takes.`,
  copiarTitulo: 'Copy the list (Stone: 3 stacks + 12) to paste into a notepad or Discord',
  nombre: displayNameEn,
  stacks: stacksEn,
  listaTexto: (titulo: string, entries: MaterialEntry[]) =>
    [titulo, ...entries.map((m) => `${m.name}: ${stacksEn(m.count, m.stack) || m.count.toLocaleString('en-US')}`)].join('\n'),
  csv: csvEn,
  copiado: 'Copied',
  noSePudo: 'Failed',
  copiar: 'Copy',
  csvTitulo: 'Download the list as CSV (opens in Excel or Google Sheets)',
  csvAria: 'Download CSV',
  abrirMateriales: 'Expand materials',
  minimizarMateriales: 'Minimize materials',
  materialesDeAria: 'Materials for',
  sinCorte: 'No slice set: same as All',
  capaDeTotal: (n: number, total: number) => `Layer ${n} of ${total}`,
  bloquesTipos: (bloques: string, n: number, tipos: number) => `${bloques} ${n === 1 ? 'block' : 'blocks'} · ${tipos} ${tipos === 1 ? 'type' : 'types'}`,
  corteSufijo: ' · slice',
  preparados: (hechos: number, total: number) => `${hechos} / ${total} gathered`,
  desmarcarTodo: 'Uncheck All',
  resaltado: 'Highlighted: ',
  quitar: 'Clear',
  capaVacia: 'Nothing to place on this layer.',
  nadaQueColocar: 'Nothing to place here.',
  preparadoAria: (nombre: string) => `Gathered: ${nombre}`,
  quitarResaltado: 'Remove highlight',
  resaltarDonde: 'Highlight where it goes',

  inventarioResumen: (items: string, n: number, huecos: number) => `${items} ${n === 1 ? 'item' : 'items'} · ${huecos} ${huecos === 1 ? 'slot' : 'slots'}`,
  bloqueados: (n: number) => ` · ${n} locked`,
  bloqueado: 'Locked',
  cerrar: 'Close',
  vacio: '(empty)',
  coordenadas: 'Coordinates from the schematic corner',
  capaMinus: (n: number) => `layer ${n}`,
  inventarioItems: (items: string) => `Inventory · ${items} items`,
  frente: 'Front',
  detras: 'Back',
  medirDistancia: 'Measure Distance',
  tocaOtro: 'Now select the other block.',
  hastaBloque: 'To',
  bloquesSufijo: ' blocks',
  enLineaRecta: (d: string) => `${d} in a straight line`,
  terminarMedir: 'Done Measuring',
  cancelar: 'Cancel',

  ayuda: {
    aria: 'How to move the viewer',
    titulo: 'How to move around',
    cerrar: 'Close help',
    unDedo: 'One finger',
    girarCentro: 'Orbit around the center of the build',
    desplazar: 'Pan',
    dosDedos: 'Two fingers',
    acercarAlejarDesplazar: 'Zoom in, zoom out and pan',
    dobleToque: 'Double tap',
    acercarteBloque: 'Zoom in on a block',
    unToque: 'Tap',
    queBloque: 'See which block it is',
    arrastrar: 'Drag',
    mirarAlrededor: 'Look around without moving',
    botonDerecho: 'Right button',
    centralO: 'Middle or',
    mayusDerecho: 'Shift + right',
    rueda: 'Scroll wheel',
    acercarCursor: 'Zoom toward the cursor',
    dobleClic: 'Double-click',
    clic: 'Click',
    atajos: 'Shortcuts',
    o: 'or',
    subirBajarCapa: 'Move up or down a layer (the height slice, or the layer in layer by layer)',
    vistas: 'Free, isometric and flat view',
    reajustarCamara: 'Reset the camera',
    hacerFoto: 'Take a screenshot',
    abrirCerrar: 'Open or close this help',
    vueloDesc: 'On by default (turn it off with its button): WASD moves you, Space and Shift go up and down',
    entendido: 'Got It',
  },

  capaACapa: 'Layer by layer',
  capaACapaDesc: 'Layer by layer: one full layer, the one below as a ghost and everything above hidden',
  bajarCapa: 'Down one layer',
  subirCapa: 'Up one layer',
  capa: 'Layer',
  capaCampo: (total: number) => `Layer, 1 to ${total}`,
  salirCapas: 'Exit layer by layer',
  capaHecha: 'Layer done',
  capasHechasDe: (hechas: number, total: number) => `${hechas} of ${total} layers done`,
  capasHechas: 'Layers done',

  brujula: 'Compass: where north, east, south and west are',
  brujulaLetras: ['N', 'E', 'S', 'W'],

  guardando: 'Saving…',
  hacerFoto: 'Take Screenshot',
  fotoPngSoloBuild: 'Transparent PNG, just the build',
  fotoJpgAtardecer: 'JPG with the sunset sky',
  fotoJpgCielo: 'JPG with the Minecraft sky',
  fotoJpgFondo: 'JPG with your background',
  fotoPng: 'Transparent PNG',
  fondo: 'Background',
  fondoExhibicion: 'Showcase mode shows the sunset sky; your background comes back when you exit.',
  fondoVistaNormal: 'Background for the normal view',
  fondos: { cielo: 'Minecraft sky', color: 'Color', imagen: 'Image', ninguno: 'No background' },
  cieloDesc: 'The in-game daytime sky, with its sun and clouds.',
  sinFondoDesc: 'Screenshots come out as transparent PNGs: just the build, no ground or sky.',
  colorFondo: 'Background color',
  deSerie: 'Default',
  volverColorSerie: 'Reset to the default color',
  imagenFondo: 'Background image',
  imagenPuesta: 'Set. Click to change it',
  imagenNinguna: 'None. Click to pick one',
  quitarImagen: 'Remove the background image',
  suelo: 'Ground',
  sueloSombra: 'Grass under the build, with its shadow',
  sueloDesc: 'Grass under the build',
  texturas: 'Textures',
  cargandoTexturas: 'Loading textures…',
  rtDesc: 'RexxStone textures: redstone is easier to read',
  hojas: 'Leaves',
  rapidas: 'Fast',
  detalladas: 'Fancy',
  hojasBloqueadas: 'This build has too many leaves for fancy mode: it would not fit in full.',
  hojasRapidas: 'Opaque: lighter on big builds.',
  hojasDetalladas: 'See-through, like in the game: heavier on big builds.',

  vistasPlanas: 'Flat views',
  girar90Titulo: 'Rotate the view 90°',
  girar90: 'Rotate 90°',
  reencuadrar: 'Reframe the build (R)',
  reajustar: 'Reset View',
  quitarVuelo: 'Turn off flight',
  vueloTitulo: 'Fly with WASD: the keys move you, and the mouse looks (left) and orbits (right)',
  vueloWasd: 'WASD Flight',
  exhibicionTitulo: 'Showcase mode: the build at sunset, with long shadows, lights and water that reflects the sky. The play button next to it makes it spin',
  exhibicion: 'Showcase Mode',
  hacerGirar: 'Spin the build',
  pausarGiro: 'Pause spinning',
  ayudaAtajos: 'Help & Shortcuts',
  vista: 'View',
  vistaLibreTitulo: 'Free view (1)',
  vistaIsoTitulo: 'Isometric view (2)',
  vistaOrtoTitulo: 'Flat views: from above, north, east, south, west and below (3)',
  libre: 'Free',
  iso: 'Iso',
  orto: 'Ortho',
  masOpciones: 'More options',
  ajustesVista: 'View Settings',
  salirPantallaCompleta: 'Exit fullscreen',
  pantallaCompleta: 'Fullscreen',
  cerrarAmpliado: 'Close the expanded viewer',

  grandeTitulo: 'This build is too big to preview in 3D',
  grandeTexto: (bloques: string) => `${bloques} blocks. You can still see its material list.`,
  construyendo: 'Building model…',
  truncadaCorta: 'Build too big: some faces are missing.',
  truncadaCortaMas: ' In the expanded viewer, slices show it piece by piece.',
  truncada: 'The build is too big to render in full and some faces are missing. Use slices to see each part complete.',
  clicExplorar: 'Click to explore in 3D',
  tocaExplorar: 'Tap to explore in 3D',
  explorar3d: 'Explore the build in 3D',
  horaDelDia: 'Time of day',
  // Mismos cortes que momentoDelDia() de showcase.ts.
  momento: (h: number) => h < 7 ? 'Dawn' : h < 11 ? 'Morning' : h < 14.5 ? 'Midday' : h < 17.5 ? 'Afternoon' : h < 19.9 ? 'Sunset' : h < 21.2 ? 'Dusk' : 'Night',
  velocidadVuelo: 'Flight speed',
  pista: {
    moverte: 'move',
    espacioMayus: 'Space / Shift',
    subirBajar: 'up and down',
    izquierdo: 'Left',
    mirar: 'look',
    derecho: 'Right',
    girar: 'orbit',
  },
  preparandoExhibicion: 'Preparing showcase…',
  sueltaArchivo: 'Drop the file to open it',
}

export const TEXTOS_VISOR: Record<IdiomaVisor, TextosVisor> = { es, en }
