import { Espacio } from '../espacio'
import { nivelPorId } from '../levels'
import { perfil, type Armado } from '../types'
import { initPhysics, Simulation } from '../simulation'
import { PresentacionRender } from './presentacion'
import { medirFluidez } from './metricas'
import type { SesionVisual } from './contrato'
import vuelta from '../../qa/fixtures/vuelta.json'

export class FalloDibujo extends Error {}

function nextFrame(signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => { cancelAnimationFrame(id); reject(signal.reason) }
    const id = requestAnimationFrame(t => {
      signal.removeEventListener('abort', abort)
      resolve(t)
    })
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** Both profiles draw the same independent game table at the player's viewport and DPR. */
export async function prepararSondeo(juego: Espacio, signal: AbortSignal) {
  await initPhysics()
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  Object.assign(canvas.style, { position:'fixed', left:'-10000px', top:'0', width:juego.width+'px', height:juego.height+'px', pointerEvents:'none' })
  canvas.setAttribute('aria-hidden','true')
  document.body.append(canvas)
  let espacio: Espacio | undefined
  try {
    const space = espacio = new Espacio(canvas, juego.proyeccion, juego.esVisor)
    space.pausarAnimaciones(true)
    const nivel = nivelPorId('vuelta'), armado = structuredClone(vuelta.armado) as unknown as Armado
    const mesa = (await space.mostrar('juego', nivel, armado))!
    signal.throwIfAborted()
    const presentation = new PresentacionRender()
    const dark = juego.oscuro

    async function probar(session: SesionVisual, probeSignal: AbortSignal, status: (text: string) => void) {
      async function dibujar(compile: boolean) {
        const frame = presentation.capture(space.scene, space.camera, space.width, space.height, space.oscuro)
        try {
          session.update(frame)
          if (compile) await session.compile()
          probeSignal.throwIfAborted()
          session.render()
          await session.waitForGPU()
        } catch (error) {
          throw new FalloDibujo(error instanceof Error ? error.message : String(error))
        }
        probeSignal.throwIfAborted()
      }

      async function medir() {
        const sim = new Simulation(nivel, armado)
        try {
          const start = await nextFrame(probeSignal)
          let now = start, frames = 0
          do {
            while (!sim.result && sim.tick * perfil.paso < (now-start)/1000) sim.step()
            mesa.dibujar(armado.piezas, null, [], null, sim.poses(), armado.conexiones, 'alRenderizar')
            await dibujar(false)
            now = await nextFrame(probeSignal)
            frames++
          } while (now-start < 2000)
          return frames * 1000 / (now-start)
        } finally { sim.dispose() }
      }

      session.setProbe(true)
      try {
        for (const noche of [!dark, dark]) {
          status(noche ? 'Comprobando iluminación nocturna…' : 'Comprobando luz de día…')
          await nextFrame(probeSignal)
          space.aplicarApariencia(noche)
          mesa.dibujar(armado.piezas, null, [], null, undefined, armado.conexiones)
          await dibujar(true)
        }
        status('Midiendo fluidez…')
        const fluidez = await medirFluidez(medir)
        const { width, height } = session.statistics()
        return { ...fluidez, width, height, theme: dark ? 'oscuro' as const : 'claro' as const }
      } finally { session.setProbe(false) }
    }
    return { probar, dispose() { space.dispose(); canvas.remove() } }
  } catch (error) { espacio?.dispose(); canvas.remove(); throw error }
}
