import { almacen } from './almacen'
import { configuracion } from './dispositivos'
import { apoyosDe, type Armado, type Nivel } from './types'
import type { SimEvent } from './simulation'

export interface Solucion {
  id: string; origen: string; escenario: string; nombre: string; desafio: string
  fecha: number; armado: Armado
  primera?: 'original' | 'recuperada'
}
export interface PrimeraVictoria { nivel: string; solucion: string; lista: boolean }
export interface OrigenVictoria { origen: string; escenario: string; marca: string; campana: boolean }
export function origenVictoria(n: Nivel, reto?: string): OrigenVictoria {
  const origen = reto ? 'taller/' + n.identidad : 'campana/' + n.id
  return { origen, escenario: origen + '/' + (reto ?? n.revision + '/' + n.perfilFisico),
    marca: reto ?? 'tuki.v1.campana.' + n.id, campana: !reto }
}

function estable(obj: unknown): string {
  return JSON.stringify(obj, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
}
export type EventoFisico = Pick<SimEvent, 'tipo' | 'paso' | 'a' | 'b'>
export async function firmaArmado(armado: Armado, eventos: readonly EventoFisico[]) {
  const piezas = armado.piezas.map(p => ({ p, fisica: estable([p.tipo, p.posicion,
    ((p.giroY % 360) + 360) % 360, configuracion(p)]) })).sort((a,b) => a.fisica.localeCompare(b.fisica))
  const ids = new Map(piezas.map(({p}, i) => [p.id, '@' + i]))
  const normalizar = (id: string) => {
    const [raiz, ...ruta] = id.split('/')
    return [ids.get(raiz) ?? raiz, ...ruta].join('/')
  }
  // Contact callbacks for simultaneous impacts may enumerate the bodies in either order.
  const traza = eventos.map(e => {
    const extremos = [normalizar(e.a), normalizar(e.b)]
    if (e.tipo === 'impacto') extremos.sort()
    return [e.paso, e.tipo, ...extremos] as const
  }).sort((a, b) => a[0] - b[0] || estable(a).localeCompare(estable(b)))
  const contenido = [
    piezas.map(({p, fisica}) => [fisica, apoyosDe(p).map(normalizar).sort()]),
    (armado.conexiones ?? []).map(c => estable([normalizar(c.mando), normalizar(c.receptor)])).sort(),
    (armado.secuencias ?? []).map(s => estable([normalizar(s.receptor), s.mandos.map(normalizar)])).sort(),
    traza,
  ]
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(contenido)))
  return Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('')
}

export async function archivarVictoria(n: Nivel, clave: OrigenVictoria, armado: Armado, eventos: EventoFisico[], fecha: number) {
  const id = clave.escenario + '/' + await firmaArmado(armado, eventos)
  const tablaMarca = clave.campana ? 'perfil' : 'victorias'
  const reserva = await almacen.transaccion([tablaMarca, 'soluciones', 'escenarios', 'primerasVictorias'], 'readwrite', tx => {
    let reservada = false
    tx.objectStore(tablaMarca).put(clave.campana ? 'true' : true, clave.marca)
    const soluciones = tx.objectStore('soluciones'), escenarios = tx.objectStore('escenarios')
    const existe = escenarios.getKey(clave.escenario)
    existe.onsuccess = () => { if (existe.result === undefined) escenarios.add(n, clave.escenario) }
    const primeras = tx.objectStore('primerasVictorias')
    const primera = clave.campana ? primeras.get(n.id) : undefined
    const previa = soluciones.get(id)
    previa.onsuccess = () => {
      // Las lecturas de esta transacción se resuelven en orden, incluso entre pestañas.
      const fija = primera && !primera.result
      if (fija) primeras.add({ nivel: n.id, solucion: id, lista: false } satisfies PrimeraVictoria)
      reservada = !!fija
      if (previa.result !== undefined) {
        if (fija) soluciones.put({ ...previa.result, armado, primera: 'original' })
        return
      }
      const contador = ['contador', clave.origen], numero = escenarios.get(contador)
      numero.onsuccess = () => {
        const siguiente = (numero.result ?? 0) + 1
        escenarios.put(siguiente, contador)
        soluciones.add({ id, origen: clave.origen, escenario: clave.escenario,
          nombre: 'Solución ' + siguiente, desafio: n.nombre, fecha, armado,
          ...(fija ? { primera: 'original' as const } : {}) } satisfies Solucion)
      }
    }
    return () => reservada ? id : undefined
  })
  almacen.avisar()
  if (clave.campana) almacen.avisar('perfil')
  return reserva
}
export function listarSoluciones(origen?: string): Promise<Solucion[]> {
  return almacen.transaccion(['soluciones'], 'readonly', tx => {
    const tabla = tx.objectStore('soluciones')
    const req = origen ? tabla.index('origen').getAll(origen) : tabla.getAll()
    return () => (req.result as Solucion[]).sort((a,b) => b.fecha - a.fecha || a.id.localeCompare(b.id))
  })
}
export async function editarSolucion(id: string, nombre: string | null) {
  let protegida = false
  await almacen.transaccion(['soluciones', 'escenarios'], 'readwrite', tx => {
    const tabla = tx.objectStore('soluciones'), req = tabla.get(id)
    req.onsuccess = () => {
      const entry = req.result as Solucion | undefined
      if (!entry) return
      if (nombre !== null) { tabla.put({ ...entry, nombre }); return }
      if (entry.primera) { protegida = true; return }
      tabla.delete(id)
      const count = tabla.index('escenario').count(entry.escenario)
      count.onsuccess = () => { if (!count.result) tx.objectStore('escenarios').delete(entry.escenario) }
    }
    return () => undefined
  })
  if (protegida) throw new Error('La primera victoria está protegida.')
  almacen.avisar()
}

export interface BorradorCampana {
  id: string; nivel: string; revisionGuardado: number; armado: Armado; fecha: number
}
export function borradoresCampana(n: Nivel): Promise<BorradorCampana[]> {
  return almacen.transaccion(['borradores'], 'readonly', tx => {
    const req = tx.objectStore('borradores').index('nivel').getAll(n.id)
    return () => (req.result as BorradorCampana[]).filter(b => b.armado.revision === n.revision && b.armado.perfilFisico === n.perfilFisico)
      .sort((a,b) => b.fecha - a.fecha)
  })
}
export function guardarBorrador(id: string, esperada: number, armado: Armado): Promise<BorradorCampana> {
  return almacen.transaccion(['borradores'], 'readwrite', tx => {
    const tabla = tx.objectStore('borradores'), req = tabla.get(id)
    let next: BorradorCampana
    req.onsuccess = () => {
      const conflicto = (req.result?.revisionGuardado ?? 0) !== esperada
      next = { id: conflicto ? crypto.randomUUID() : id, nivel: armado.nivel, revisionGuardado: conflicto ? 1 : esperada + 1,
        armado, fecha: Date.now() }
      tabla.put(next)
    }
    return () => next
  })
}
export const idBorrador = (n: Nivel) => [n.id, n.revision, n.perfilFisico].join('/')
