import { planificar, type Volumen } from './director'
import { Grabador, type Repeticion } from './repeticion'
import { initPhysics, Simulation } from './simulation'
import { perfil, type Armado, type Nivel } from './types'

export type Trabajo = { nivel: Nivel; armado: Armado } |
  { clip: Repeticion; volumenes: Volumen[]; aspecto: number; azimut: number }

async function reconstruir(nivel: Nivel, armado: Armado) {
  if (nivel.perfilFisico !== perfil.id) return null
  await initPhysics()
  const sim = new Simulation(nivel, armado)
  try {
    const grabador = new Grabador(sim, sim.poses())
    while (!sim.result && sim.tick < 36000) {
      const eventos = sim.step()
      grabador.capturar(sim, sim.poses(), eventos)
    }
    if (!sim.result) throw new Error('La simulación no llegó al reposo.')
    return sim.result === 'victoria' ? grabador.finalizar() : null
  } finally { sim.dispose() }
}

self.onmessage = async ({ data }: MessageEvent<Trabajo>) => {
  try {
    const resultado = 'clip' in data ? planificar(data.clip, data.volumenes, data.aspecto, data.azimut)
      : await reconstruir(data.nivel, data.armado)
    self.postMessage({ resultado })
  } catch (error) { self.postMessage({ error: (error as Error).message }) }
}
