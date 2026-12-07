import { almacen } from './almacen'
import { claveApariencia, prefijo } from './claves'
import { descargarDocumento } from './descargas'
import type { Guardados } from './guardado'

export const claveMovimiento = prefijo + 'preferencias.movimiento'
const esArranque = (k: string) => k === claveApariencia || k === claveMovimiento
const migrada = 'migracion-local-v1'
const esAnterior = (k: string) => !esArranque(k) && (
  /^tuki\.v1\.(campana\.[\w-]+|preferencias\.(audio|visuales|calidadFotorealista|proyeccionCamara|volumen\.(musica|mesa|ambiente|interfaz)|favorito\.[0-8]))$/.test(k) ||
  /^tuki\.render\.(comprobacion|aprobacion\.(alta|equilibrada))$/.test(k)
)

type LecturaAnterior = (valores: Map<string, string>) => Map<string, string>

/** Synchronous reads for the UI. Each pending key keeps its latest value across asynchronous writes. */
class DatosPerfil {
  private valores = new Map<string, string>()
  private pendientes = new Map<string, { valor: string | null }>()
  private guardados?: Guardados
  private lectura = 0

  pendiente(k: string) { return this.pendientes.has(k) }
  getItem(k: string): string | null {
    if (esArranque(k)) return localStorage.getItem(k)
    return this.valores.get(k) ?? null
  }
  setItem(k: string, valor: string) {
    if (esArranque(k)) { localStorage.setItem(k, valor); return }
    if (this.valores.get(k) !== valor) this.encolar(k, valor)
  }
  removeItem(k: string) {
    if (this.valores.has(k)) this.encolar(k, null)
  }
  private encolar(k: string, valor: string | null) {
    if (valor === null) this.valores.delete(k)
    else this.valores.set(k, valor)
    const anterior = this.pendientes.get(k)
    const identidad = anterior ?? { valor }
    identidad.valor = valor
    this.pendientes.set(k, identidad)
    this.guardados!.agregar(identidad, async () => {
      await almacen.transaccion(['perfil'], 'readwrite', tx => {
        const tabla = tx.objectStore('perfil')
        if (valor === null) tabla.delete(k)
        else tabla.put(valor, k)
        return () => undefined
      })
      if (identidad.valor === valor) this.pendientes.delete(k)
      almacen.avisar('perfil')
    }, () => descargarDocumento(Object.fromEntries(this.valores), 'Preferencias', '.json'))
  }
  async actualizar() {
    const turno = ++this.lectura
    const leidos = await almacen.transaccion(['perfil'], 'readonly', tx => {
      const tabla = tx.objectStore('perfil'), keys = tabla.getAllKeys(), values = tabla.getAll()
      return () => new Map(keys.result.flatMap((k, i) => typeof k === 'string' && typeof values.result[i] === 'string'
        ? [[k, values.result[i]] as [string, string]] : []))
    })
    if (turno !== this.lectura) return
    for (const [k, { valor }] of this.pendientes) {
      if (valor === null) leidos.delete(k)
      else leidos.set(k, valor)
    }
    this.valores = leidos
  }
  async iniciar(guardados: Guardados, normalizar: LecturaAnterior) {
    this.guardados = guardados
    let anteriores = new Map<string, string>(), localDisponible = true
    try {
      for (const k of Object.keys(localStorage).filter(esAnterior)) {
        const valor = localStorage.getItem(k)
        if (valor !== null) anteriores.set(k, valor)
      }
    } catch { localDisponible = false }
    this.valores = normalizar(new Map(anteriores))
    const importar = async () => {
      if (!localDisponible) { await this.actualizar(); return }
      const datos = normalizar(new Map(anteriores))
      const limpiar = await almacen.transaccion(['perfil'], 'readwrite', tx => {
        const tabla = tx.objectStore('perfil'), marca = tabla.get(migrada)
        let copia: [string,string][] = []
        marca.onsuccess = () => {
          const previas: [string,string][] = marca.result?.claves ?? []
          if (marca.result && !anteriores.size) { copia = previas; return }
          // An older tab may have saved another victory during the upgrade. Import missing keys only.
          for (const [k, v] of datos) {
            const existe = tabla.getKey(k)
            existe.onsuccess = () => { if (existe.result === undefined) tabla.put(v, k) }
          }
          copia = [...new Map([...previas, ...anteriores])]
          tabla.put({ claves: copia }, migrada)
        }
        return () => copia
      })
      // Compare the captured values before cleaning up, including after an interrupted upgrade.
      if (limpiar.length) {
        try {
          for (const [k, v] of limpiar) if (localStorage.getItem(k) === v) localStorage.removeItem(k)
        } catch { await this.actualizar(); return }
        await almacen.transaccion(['perfil'], 'readwrite', tx => {
          tx.objectStore('perfil').put({ claves: [] }, migrada)
          return () => undefined
        })
      }
      await this.actualizar()
      anteriores = new Map()
    }
    try { await importar() }
    catch {
      guardados.agregar(this, async () => { await importar(); almacen.avisar('perfil') },
        () => descargarDocumento(Object.fromEntries(this.valores), 'Perfil', '.json'))
    }
  }
}
export const datosPerfil = new DatosPerfil()
