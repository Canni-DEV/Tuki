import { Vector3 } from 'three'
import { ajustesDirector, consultar, ojo, suavizarAltos, type Plan } from './director'
import type { Trabajo } from './cine.worker'
import { Lector, type Repeticion } from './repeticion'
import type { Espacio } from './espacio'
import type { Armado, Nivel } from './types'
import { recuperarAnteriores } from './archivo-cine'

// Una cola por preparación. Sólo hay una solicitud en vuelo y cancelar libera también el mundo físico.
export class Preparador {
  private worker?: Worker
  constructor(private signal: AbortSignal) {}

  private ejecutar<T>(tarea: Trabajo) {
    this.signal.throwIfAborted()
    const worker = this.worker ??= new Worker(new URL('./cine.worker.ts', import.meta.url), { type:'module' })
    return new Promise<T>((resolve,reject) => {
      const cancelar = () => { limpiar(); reject(this.signal.reason) }
      const limite = setTimeout(() => { limpiar(); reject(new Error('Se agotó el tiempo de preparación.')) }, 60000)
      const limpiar = () => {
        this.signal.removeEventListener('abort',cancelar)
        clearTimeout(limite)
        worker.onmessage = worker.onerror = null
      }
      this.signal.addEventListener('abort',cancelar,{ once:true })
      worker.onmessage = ({data}) => { limpiar(); if (data.error) reject(new Error(data.error)); else resolve(data.resultado) }
      worker.onerror = () => { limpiar(); reject(new Error('No se pudo preparar la repetición.')) }
      worker.postMessage(tarea)
    })
  }
  recrear(nivel: Nivel, armado: Armado) { return this.ejecutar<Repeticion|null>({ nivel, armado }) }
  cerrar() { this.worker?.terminate(); this.worker = undefined }

  async preparar(espacio: Espacio, nivel: Nivel, armado: Armado, clip: Repeticion) {
    this.signal.throwIfAborted()
    const { Mesa } = await import('./scene')
    const mesa = new Mesa(espacio,nivel)
    const lector = new Lector(clip)
    try {
      await mesa.preparar(armado.piezas,false,() => !this.signal.aborted)
      this.signal.throwIfAborted()
      mesa.dibujar(armado.piezas,null,[],null,lector.posicionar(0),armado.conexiones)
      const volumenes = mesa.volumenesDirector(clip.cuerpos)
      const aspecto = espacio.width/espacio.height
      const plan = await this.ejecutar<Plan>({ clip, volumenes, aspecto, azimut:nivel.camara.azimut })
      // Contrastar el recorrido con las mallas reales. Si un obstáculo tapa el relevo,
      // elevar el plano con una rampa de entrada y salida, sin saltar hacia otro eje.
      let inicio = performance.now(), ocultos = 0, muestras = 0
      const correcciones = plan.claves.map(() => 0)
      for (const [i,c] of plan.claves.entries()) {
        if (i%3 && i!==plan.claves.length-1) continue
        if (performance.now()-inicio > 9) {
          await new Promise<void>(r => setTimeout(r,0))
          inicio = performance.now()
        }
        this.signal.throwIfAborted()
        mesa.dibujar(armado.piezas,null,[],null,lector.posicionar(c.paso),armado.conexiones)
        const v = consultar(plan,c.tiempo,aspecto).vista
        const cantidad = mesa.ocultosDirector(ojo(v), c.objetivos)
        muestras += c.objetivos.length
        ocultos += cantidad
        if (!cantidad) continue
        const elevar = Math.min(.22,1.38-v.elevacion)
        if (mesa.ocultosDirector(ojo({ ...v, elevacion:v.elevacion+elevar }),c.objetivos) >= cantidad) continue
        for (const [j,otra] of plan.claves.entries())
          correcciones[j] = Math.max(correcciones[j], elevar-.35*Math.abs(otra.tiempo-c.tiempo))
      }
      for (const [i,c] of plan.claves.entries()) {
        c.elevacion += correcciones[i]
        if (i) {
          const anterior = plan.claves[i-1]
          const delta = Math.hypot(c.azimut-anterior.azimut,c.elevacion-anterior.elevacion)
          const maximo = (c.tiempo-anterior.tiempo)*ajustesDirector.gradosSegundo*Math.PI/180
          if (delta > maximo) {
            c.azimut = anterior.azimut + (c.azimut-anterior.azimut)*maximo/delta
            c.elevacion = anterior.elevacion + (c.elevacion-anterior.elevacion)*maximo/delta
          }
        }
      }
      for (const [i,c] of plan.claves.entries()) {
        const v=consultar(plan,c.tiempo,aspecto).vista
        c.alto += correcciones[i]*.5*c.alto + v.centro.distanceTo(new Vector3(...c.centro))*2
      }
      suavizarAltos(plan.claves)
      return { plan, clip, nivel, armado, diagnostico:{ ocultos, muestras } }
    } finally { mesa.dispose() }
  }
}

export type Toma = Awaited<ReturnType<Preparador['preparar']>>

export async function recuperar(completados: Nivel['id'][]) {
  const preparador = new Preparador(new AbortController().signal)
  try { await recuperarAnteriores(completados,(n,s) => preparador.recrear(n,s.armado)) }
  finally { preparador.cerrar() }
}
