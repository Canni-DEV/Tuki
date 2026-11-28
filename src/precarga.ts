import { objetosDeNivel } from './levels'
import { anticiparModelo } from './modelos'
import { assemblies } from './shapes'
import { esMesaLibre, pieceAsset, tipos, type Nivel, type PiezaColocada, type TipoColocable } from './types'
import type { Calidad } from './render/contrato'

export type PerfilMiniaturas = 'actual' | Calidad
const variantes = { lanzador: 'launcher', placa: 'springplate', elevador: 'lift', retenedor: 'holder' } as const
export function tiposDeMesa(nivel: Nivel) {
  return tipos.filter(tipo => esMesaLibre(nivel) || nivel.inventario[tipo] > 0)
}

export function activosDeMesa(nivel: Nivel, piezas: PiezaColocada[], edicion: boolean) {
  const activos = new Set(objetosDeNivel(nivel).map(p => p.activo))
  for (const p of piezas) activos.add(pieceAsset(p.tipo, p.configuracion))
  if (edicion) for (const tipo of tiposDeMesa(nivel)) {
    activos.add(pieceAsset(tipo))
    const prefijo = variantes[tipo as keyof typeof variantes]
    if (prefijo) for (const id of Object.keys(assemblies)) if (id.startsWith(prefijo)) activos.add(id)
  }
  return activos
}

// A single outstanding speculative asset can be shared with a foreground request.
// Yield before each new one so a change of destination drops the rest of the queue.
export async function anticiparMesa(nivel: Nivel, piezas: PiezaColocada[], perfil: PerfilMiniaturas, vigente: () => boolean,
  prepararTipo?: (tipo: TipoColocable) => Promise<void>) {
  for (const activo of activosDeMesa(nivel, piezas, true)) {
    await tiempoLibre()
    if (!vigente() || document.hidden) return
    await anticiparModelo(activo, vigente)
  }
  for (const tipo of tiposDeMesa(nivel)) {
    await tiempoLibre()
    if (!vigente() || document.hidden) return
    await Promise.all([prepararIcono(perfil, tipo), prepararTipo?.(tipo)])
  }
}

function tiempoLibre() {
  return new Promise<void>(resolve => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 160 })
    else setTimeout(resolve, 16)
  })
}

const iconos = new Map<string, Promise<HTMLImageElement>>()
const listos = new Set<string>(), fallidos = new Set<string>()
function rutaIcono(perfil: PerfilMiniaturas, tipo: TipoColocable) {
  return import.meta.env.BASE_URL + 'miniaturas/' + perfil + '/' + pieceAsset(tipo) + '.webp'
}
export function urlMiniatura(perfil: PerfilMiniaturas, tipo: TipoColocable) {
  const url = rutaIcono(perfil, tipo)
  if (!fallidos.has(url)) return url
  const alternativa = rutaIcono('actual', tipo)
  return fallidos.has(alternativa) ? undefined : alternativa
}
function prepararIcono(perfil: PerfilMiniaturas, tipo: TipoColocable) {
  const url = rutaIcono(perfil, tipo)
  let lista = iconos.get(url)
  if (!lista) {
    const imagen = new Image()
    imagen.src = url
    lista = imagen.decode().then(() => {
      listos.add(url)
      fallidos.delete(url)
      return imagen
    }).catch(error => {
      iconos.delete(url)
      fallidos.add(url)
      throw error
    })
    iconos.set(url, lista)
  }
  return lista
}
export function prepararIconos(perfil: PerfilMiniaturas, nivel: Nivel) {
  return Promise.allSettled(tiposDeMesa(nivel).map(tipo => prepararIcono(perfil, tipo)))
}
export function estadoIconos(perfil: PerfilMiniaturas) {
  const prefijo = import.meta.env.BASE_URL + 'miniaturas/' + perfil + '/'
  return { thumbnails: [...listos].filter(url => url.startsWith(prefijo)).length,
    thumbnailError: [...fallidos].filter(url => url.startsWith(prefijo)).join(', ') }
}
