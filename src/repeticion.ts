import { Quaternion } from 'three'
import type { EstadoDispositivo, FaseDispositivo } from './dispositivos-simulacion'
import type { BodyPose, Rodadura, SimEvent, Simulation } from './simulation'
import { perfil } from './types'

export interface Repeticion {
  version: 1
  perfilFisico: string
  paso: number
  victoria: number
  fin: number
  cuerpos: string[]
  pasos: Uint32Array
  poses: Float32Array
  eventos: SimEvent[]
  fases: { paso: number; id: string; fase: FaseDispositivo }[]
  rodaduras: { paso: number; valores: [string, Rodadura][] }[]
}

// Las poses de Simulation ya están disponibles al dibujar. Copiar sólo los números,
// nunca retener referencias al mundo de Rapier ni al búfer interpolado de la vista.
export class Grabador {
  private cuerpos: string[]
  private muestras: number[] = []
  private datos: Float32Array
  private victoria = 0
  private eventos: SimEvent[] = []
  private fases: Repeticion['fases'] = []
  private rodaduras: Repeticion['rodaduras'] = []
  private anteriores = new Map<string, FaseDispositivo>()
  private rodando = false

  constructor(sim: Simulation, inicial: Map<string, BodyPose>) {
    this.cuerpos = [...inicial.keys()]
    this.datos = new Float32Array(7 * this.cuerpos.length * 120)
    this.capturar(sim, inicial, [])
  }

  capturar(sim: Simulation, poses: Map<string, BodyPose>, eventos: SimEvent[]) {
    const paso = sim.tick
    for (const evento of eventos) {
      this.eventos.push(evento)
      if (evento.tipo === 'victoria') this.victoria = paso
    }
    for (const [id, estado] of sim.dispositivos.estados) {
      if (this.anteriores.get(id) === estado.fase) continue
      this.fases.push({ paso, id, fase: estado.fase })
      this.anteriores.set(id, estado.fase)
    }
    if (paso % 2 && paso !== this.victoria && !sim.result) return
    if (sim.rodaduras.size || this.rodando) this.rodaduras.push({ paso, valores: [...sim.rodaduras] })
    this.rodando = !!sim.rodaduras.size
    let offset = this.muestras.length * this.cuerpos.length * 7
    if (offset === this.datos.length) {
      const ampliado = new Float32Array(this.datos.length * 2)
      ampliado.set(this.datos)
      this.datos = ampliado
    }
    this.muestras.push(paso)
    for (const id of this.cuerpos) {
      const pose = poses.get(id)!
      this.datos.set(pose.p, offset)
      this.datos.set(pose.q, offset + 3)
      offset += 7
    }
  }

  finalizar(): Repeticion {
    if (!this.victoria) throw new Error('La repetición no llega a la meta.')
    return {
      version: 1, perfilFisico: perfil.id, paso: perfil.paso, victoria: this.victoria, fin: this.muestras.at(-1)!,
      cuerpos: this.cuerpos, pasos: Uint32Array.from(this.muestras),
      poses: this.datos.slice(0, this.muestras.length * this.cuerpos.length * 7),
      eventos: this.eventos, fases: this.fases, rodaduras: this.rodaduras,
    }
  }
}

export class Lector {
  readonly poses = new Map<string, BodyPose>()
  readonly estados = new Map<string, EstadoDispositivo>()
  readonly rodaduras = new Map<string, Rodadura>()
  private muestra = 0
  private evento = 0
  private fase = 0
  private rodadura = 0
  private desde = new Quaternion()
  private hasta = new Quaternion()

  constructor(readonly clip: Repeticion) {
    for (const id of clip.cuerpos) this.poses.set(id, { p: [0,0,0], q: [0,0,0,1] })
  }

  // La verificación de cámara puede consultar cualquier instante sin emitir audio.
  posicionar(paso: number) {
    const { pasos, cuerpos, poses } = this.clip
    while (this.muestra && pasos[this.muestra] > paso) this.muestra--
    while (pasos[this.muestra + 1] <= paso) this.muestra++
    const i = this.muestra, j = Math.min(i + 1, pasos.length - 1)
    const t = i === j ? 0 : (paso - pasos[i]) / (pasos[j] - pasos[i])
    let a = i * cuerpos.length * 7, b = j * cuerpos.length * 7
    for (const pose of this.poses.values()) {
      for (let k = 0; k < 3; k++) pose.p[k] = poses[a+k] + (poses[b+k] - poses[a+k]) * t
      this.desde.fromArray(poses,a+3).normalize().slerp(this.hasta.fromArray(poses,b+3).normalize(),t).toArray(pose.q)
      a += 7
      b += 7
    }
    return this.poses
  }

  avanzar(paso: number, emitir: (e: SimEvent) => void) {
    const { eventos, fases, rodaduras } = this.clip
    this.posicionar(paso)
    while (eventos[this.evento]?.paso <= paso) emitir(eventos[this.evento++])
    while (fases[this.fase]?.paso <= paso) {
      const f = fases[this.fase++]
      this.estados.set(f.id, { fase: f.fase })
    }
    while (rodaduras[this.rodadura]?.paso <= paso) {
      this.rodaduras.clear()
      for (const [id, valor] of rodaduras[this.rodadura++].valores) this.rodaduras.set(id, valor)
    }
  }
}
