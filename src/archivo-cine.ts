import { almacen } from './almacen'
import { campana, niveles, variantes } from './levels'
import type { PrimeraVictoria, Solucion } from './soluciones'
import type { Repeticion } from './repeticion'
import { perfil, type IdNivel, type Nivel } from './types'

export const ordenPelicula = campana.flatMap(n => [n, ...variantes.filter(v => v.varianteDe === n.id)])
export const claveEstreno = 'tuki.cine.estreno'
export interface Capitulo { nivel: Nivel; solucion: Solucion; clip: Repeticion }

export async function coleccion() {
  const entradas = await almacen.transaccion(['primerasVictorias'], 'readonly', tx => {
    const req = tx.objectStore('primerasVictorias').getAll()
    return () => req.result as PrimeraVictoria[]
  })
  return new Map(entradas.map(v => [v.nivel, v]))
}

export async function leerCapitulo(id: string): Promise<Capitulo> {
  const solucion = await almacen.leer<Solucion>('soluciones', id)
  if (!solucion) throw new Error('Falta la solución de esta mesa.')
  const [nivel, clip] = await Promise.all([
    almacen.leer<Nivel>('escenarios', solucion.escenario), almacen.leer<Repeticion>('repeticiones', id),
  ])
  if (!nivel || clip?.version !== 1) throw new Error('No se pudo recuperar ' + solucion.desafio + '.')
  return { nivel, solucion, clip }
}

export async function guardarRepeticion(nivel: IdNivel, id: string, clip: Repeticion, recuperada = false) {
  const guardada = await almacen.transaccion(['primerasVictorias','soluciones','repeticiones'], 'readwrite', tx => {
    const primeras = tx.objectStore('primerasVictorias'), soluciones = tx.objectStore('soluciones')
    const entrada = primeras.get(nivel), registro = soluciones.get(id)
    let escrita = false
    registro.onsuccess = () => {
      const previa = entrada.result as PrimeraVictoria | undefined
      const solucion = registro.result as Solucion | undefined
      if (!solucion || solucion.origen !== 'campana/' + nivel || previa?.lista) return
      if (previa ? previa.solucion !== id : !recuperada) return
      if (!previa) soluciones.put({ ...solucion, primera: 'recuperada' })
      primeras.put({ nivel, solucion: id, lista: true } satisfies PrimeraVictoria)
      tx.objectStore('repeticiones').put(clip, id)
      escrita = true
    }
    return () => escrita
  })
  if (guardada) almacen.avisar()
  return guardada
}

// Sólo el ganador de la transacción puede iniciar el estreno automático.
export function registrarEstreno() {
  return almacen.transaccion(['perfil'], 'readwrite', tx => {
    const tabla = tx.objectStore('perfil'), leida = tabla.getKey(claveEstreno)
    leida.onsuccess = () => { if (!leida.result) tabla.add('true', claveEstreno) }
    return () => !leida.result
  })
}

export async function recuperarAnteriores(completados: IdNivel[], recrear: (n: Nivel, s: Solucion) => Promise<Repeticion | null>) {
  const primeras = await coleccion()
  for (const n of niveles) {
    const previa = primeras.get(n.id)
    if (!completados.includes(n.id) || previa?.lista) continue
    const candidatas = await almacen.transaccion<Solucion[]>(['soluciones'], 'readonly', tx => {
      const tabla = tx.objectStore('soluciones')
      const req = tabla.index('origen').getAll('campana/' + n.id)
      return () => {
        const candidatas = req.result as Solucion[]
        if (previa) return candidatas.filter(s => s.id === previa.solucion)
        return candidatas.sort((a,b) => a.fecha - b.fecha || a.id.localeCompare(b.id))
      }
    })
    for (const solucion of candidatas) {
      const marca = 'tuki.cine.incompatible.' + perfil.id + '/' + solucion.id
      if (await almacen.leer('perfil', marca)) continue
      const escenario = await almacen.leer<Nivel>('escenarios', solucion.escenario)
      const clip = escenario?.perfilFisico === perfil.id ? await recrear(escenario, solucion) : null
      if (clip) {
        if (await guardarRepeticion(n.id, solucion.id, clip, true)) break
        continue
      }
      // No recalcular una incompatibilidad confirmada hasta que cambie el perfil.
      // Si el guardado se interrumpió, permitir otra grabación sin desproteger la copia original.
      await almacen.transaccion(['perfil','primerasVictorias'], 'readwrite', tx => {
        tx.objectStore('perfil').put('true', marca)
        const tabla = tx.objectStore('primerasVictorias'), entrada = tabla.get(n.id)
        entrada.onsuccess = () => {
          if (entrada.result?.solucion !== solucion.id || entrada.result.lista) return
          tabla.delete(n.id)
        }
        return () => undefined
      })
    }
  }
}
