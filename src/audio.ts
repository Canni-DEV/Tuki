import { Musica, precargarRespuestas } from './musica'
import type { Familia, Preferencias } from './progreso'
import type { Rodadura, SimEvent } from './simulation'
import type { Vec3 } from './types'

// Frequency, decay in seconds, noise proportion and final pitch ratio.
type Timbre = readonly [number, number, number, number]
const timbres = {
  colocar: [600, .045, .35, .72], fila: [780, .105, .68, .46],
  mover: [380, .09, .86, .72], girar: [510, .065, .75, 1.22],
  retirar: [460, .06, .45, 1.35], deshacer: [490, .085, .32, .53],
  empujon: [230, .048, .7, .65], domino: [690, .049, .46, .70],
  mesa: [235, .085, .56, .62], libro: [175, .039, .83, .55],
  ceramica: [1780, .22, .06, .994], vidrio: [1340, .082, .15, .91], aterrizaje: [790, .065, .39, .74],
  disparo: [330,.12,.35,2.1],
  captura: [810, .035, .59, 1.13], canal: [970, .088, .32, .92],
  embudo: [1190, .115, .34, .93], bandeja: [180, .098, .38, .75],
  llave: [1480, .03, .43, .62], pestillo: [1040, .052, .6, .50],
  tablero: [210, .12, .59, .70], pendulo: [510, .105, .25, .91],
  balancin: [385, .071, .51, .70], navegar: [680, .026, .22, .86],
  invalida: [275, .081, .30, .68],
} as const satisfies Record<string, Timbre>
type Efecto = keyof typeof timbres
type Edicion = 'colocar' | 'fila' | 'mover' | 'girar' | 'retirar' | 'deshacer'

function impacto(a: string, b: string): Efecto {
  const piezas = [a, b]
  if (piezas.includes('tray')) return 'bandeja'
  if (piezas.includes('cup') || piezas.includes('tumbler')) return 'ceramica'
  if (piezas.includes('bob')) return 'pendulo'
  if (piezas.includes('lever')) return 'balancin'
  if (piezas.includes('book')) return 'libro'
  if (piezas.includes('funnel')) return 'embudo'
  if (piezas.includes('channel') || piezas.includes('bend') || piezas.includes('diverter')) return 'canal'
  if (piezas.includes('ball') && (piezas.includes('table') || piezas.includes('ramp'))) return 'aterrizaje'
  if (piezas.includes('table') || piezas.includes('block')) return 'mesa'
  if (piezas.includes('ball')) return 'vidrio'
  return 'domino'
}

const superficies: Record<string, number> = { book: 285, ramp: 640, funnel: 1620, channel: 1140, bend: 1320, tray: 340 }
type Ruido = { source: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode; pan: StereoPannerNode }

/** Each output has its own clock. Suspending the table preserves even scheduled envelopes and looping sources. */
class SalidaAudio {
  readonly ctx = new AudioContext()
  readonly canales = new Map<Familia, GainNode>()
  private master = this.ctx.createGain()
  private activa = true

  constructor(preferencias: Preferencias, familias: Familia[]) {
    this.master.gain.value = preferencias.audio ? .75 : 0
    const limitador = this.ctx.createDynamicsCompressor()
    limitador.threshold.value = -5
    limitador.knee.value = 3
    limitador.ratio.value = 12
    this.master.connect(limitador).connect(this.ctx.destination)
    for (const familia of familias) {
      const canal = this.ctx.createGain()
      canal.gain.value = preferencias.volumenes[familia] / 100
      canal.connect(this.master)
      this.canales.set(familia, canal)
    }
  }
  actualizar(p: Preferencias, familia?: Familia) {
    if (familia) this.canales.get(familia)?.gain.setTargetAtTime(p.volumenes[familia] / 100, this.ctx.currentTime, .008)
    else this.master.gain.setTargetAtTime(p.audio ? .75 : 0, this.ctx.currentTime, .006)
  }
  activar(activa: boolean) {
    const cambio = activa !== this.activa
    this.activa = activa
    if (this.ctx.state === 'closed' || (!cambio && this.ctx.state === (activa ? 'running' : 'suspended'))) return
    void (activa ? this.ctx.resume() : this.ctx.suspend()).then(() => {
      if (activa !== this.activa) this.activar(this.activa)
    }).catch(() => {})
  }
}

export class Sonido {
  private sesion?: SalidaAudio
  private intento?: SalidaAudio
  private visibleAhora = true
  private pausaIntento = false
  private noise?: AudioBuffer
  private musica?: Musica
  pelicula(progreso?: number) { this.musica?.pelicula(progreso) }
  private rodando = new Map<string, Ruido>()
  private voces = new Map<OscillatorNode, { parar: () => void; intento: boolean; prioridad: boolean }>()
  private contactos = new Map<string, number>()
  private ultimoContacto = -Infinity
  private frase?: AudioBufferSourceNode
  private finFrase = -Infinity
  private finDeEfectos?: ConstantSourceNode
  private enPrueba = false

  constructor(private preferencias: Preferencias, private modo: 'juego' | 'visor') {}

  iniciar() {
    if (document.hidden || !this.visibleAhora || typeof AudioContext === 'undefined') return
    if (!this.intento) {
      try { this.intento = new SalidaAudio(this.preferencias, this.modo === 'visor' ? ['mesa'] : ['mesa', 'interfaz']) }
      catch { return }
      const c = this.intento.ctx
      this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
      const data = this.noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    }
    this.intento.activar(!this.pausaIntento)
    if (this.modo === 'visor') return
    if (this.preferencias.audio) void precargarRespuestas()
    if (!this.sesion) {
      try { this.sesion = new SalidaAudio(this.preferencias, ['musica', 'ambiente', 'interfaz']) }
      catch { return }
      this.ruido(this.sesion.canales.get('ambiente')!, 345, .055)
      this.musica = new Musica(this.sesion.ctx, this.sesion.canales.get('musica')!)
      if (this.enPrueba) this.musica.mezclar(true)
    }
    this.sesion.activar(true)
    this.musica?.visible(true)
  }
  actualizar(familia?: Familia) {
    this.sesion?.actualizar(this.preferencias, familia)
    this.intento?.actualizar(this.preferencias, familia)
  }
  private ruido(canal: GainNode, frecuencia: number, volumen: number): Ruido {
    const c = canal.context, source = c.createBufferSource(), filter = c.createBiquadFilter()
    const gain = c.createGain(), pan = c.createStereoPanner()
    source.buffer = this.noise!
    source.loop = true
    filter.type = 'lowpass'
    filter.frequency.value = frecuencia
    gain.gain.value = volumen
    source.connect(filter).connect(gain).connect(pan).connect(canal)
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); pan.disconnect() }
    source.start(0, Math.random() * this.noise!.duration)
    return { source, filter, gain, pan }
  }
  private golpe(efecto: Efecto, canal: 'mesa' | 'interfaz', volumen: number,
    opciones: { pan?: number; variacion?: number } = {}) {
    const salida = (canal === 'mesa' ? this.intento : this.sesion)?.canales.get(canal)
    if (!salida || !this.preferencias.audio || !this.preferencias.volumenes[canal]) return
    const c = salida.context
    // Limit simultaneous transients but keep an arriving mechanism audible.
    const prioridad = ['llave', 'pestillo', 'tablero', 'pendulo', 'balancin', 'bandeja'].includes(efecto)
    if (this.voces.size >= (canal === 'mesa' ? 20 : 24)) {
      if (!prioridad) return
      const reemplazo = [...this.voces].find(([, voz]) => !voz.prioridad)
      if (!reemplazo) return
      reemplazo[1].parar()
      this.voces.delete(reemplazo[0])
    }
    const [base, duracion, textura, final] = timbres[efecto]
    const hz = base * (opciones.variacion ?? 1), t = c.currentTime, fin = t + duracion
    const tono = c.createOscillator(), noise = c.createBufferSource(), filter = c.createBiquadFilter()
    const cuerpo = c.createGain(), roce = c.createGain(), env = c.createGain(), pan = c.createStereoPanner()
    tono.type = efecto === 'ceramica' || efecto === 'vidrio' ? 'sine' : 'triangle'
    tono.frequency.setValueAtTime(hz, t)
    tono.frequency.exponentialRampToValueAtTime(hz * final, fin)
    cuerpo.gain.value = 1 - textura
    roce.gain.value = textura * 2
    noise.buffer = this.noise!
    filter.type = 'bandpass'
    filter.frequency.value = hz * 2.4
    tono.connect(cuerpo).connect(env)
    noise.connect(filter).connect(roce).connect(env)
    env.connect(pan).connect(salida)
    pan.pan.value = opciones.pan ?? 0
    env.gain.setValueAtTime(.0001, t)
    env.gain.exponentialRampToValueAtTime(volumen, t + .002)
    env.gain.exponentialRampToValueAtTime(.0001, fin)
    this.voces.set(tono, { prioridad, intento: canal === 'mesa',
      parar: () => { env.disconnect(); tono.stop(); noise.stop() } })
    tono.onended = () => {
      this.voces.delete(tono)
      for (const node of [tono, noise, filter, cuerpo, roce, env, pan]) node.disconnect()
    }
    tono.start(t)
    noise.start(t, Math.random() * (this.noise!.duration - duracion))
    tono.stop(fin)
    noise.stop(fin)
  }
  edicion(gesto: Edicion, pan = 0) { this.golpe(gesto, 'mesa', .23, { pan }) }
  interfaz(accion: 'navegar' | 'invalida') {
    this.golpe(accion, 'interfaz', accion === 'navegar' ? .12 : .19)
  }
  empezar() {
    this.enPrueba = true
    this.musica?.mezclar(true)
  }
  evento(e: SimEvent, paneo: (pos: Vec3) => number) {
    if (!this.intento) return
    let efecto: Efecto
    let volumen = .31, variacion = 1
    switch (e.tipo) {
      case 'empujon': efecto = 'empujon'; break
      case 'captura': efecto = 'captura'; break
      case 'liberacion': efecto = 'pestillo'; break
      case 'disparo': efecto = 'disparo'; break
      case 'senal-ignorada': efecto = 'invalida'; break
      case 'bloqueo': efecto = 'invalida'; break
      case 'llave': efecto = e.materialB === 'leaf' ? 'pestillo' : 'llave'; break
      case 'tope': efecto = e.materialA === 'leaf' || e.materialA === 'doorleaf' ? 'tablero' : e.materialA === 'slider' ? 'pestillo' : 'balancin'; break
      case 'impacto': {
        const par = [e.a, e.b].sort().join('|')
        if (e.paso - (this.contactos.get(par) ?? -Infinity) < 6) return
        this.contactos.set(par, e.paso)
        efecto = impacto(e.materialA, e.materialB)
        volumen = Math.min(.46, .075 + .18 * Math.sqrt(e.fuerza))
        variacion = 1 + .07 * Math.sin(e.paso + par.length)
        break
      }
      default: return
    }
    this.ultimoContacto = this.intento.ctx.currentTime
    this.golpe(efecto, 'mesa', volumen, { pan: e.posicion ? paneo(e.posicion) : 0, variacion })
  }
  rodar(bolitas: ReadonlyMap<string, Rodadura>, paneo: (pos: Vec3) => number) {
    const salida = this.intento?.canales.get('mesa')
    if (!salida) return
    const c = salida.context
    const audibles = this.preferencias.audio && this.preferencias.volumenes.mesa
      ? [...bolitas].filter(([, r]) => r.velocidad > .015).sort((a, b) => b[1].velocidad - a[1].velocidad).slice(0, 6) : []
    const activas = new Set(audibles.map(([id]) => id))
    for (const [id, voz] of this.rodando) {
      if (activas.has(id)) continue
      voz.gain.gain.setTargetAtTime(0, c.currentTime, .003)
      voz.source.stop(c.currentTime + .015)
      this.rodando.delete(id)
    }
    for (const [id, r] of audibles) {
      let voz = this.rodando.get(id)
      if (!voz) { voz = this.ruido(salida, 600, 0); this.rodando.set(id, voz) }
      voz.filter.frequency.setTargetAtTime((superficies[r.material] ?? 470) + r.velocidad * 540, c.currentTime, .02)
      voz.filter.Q.value = r.material === 'funnel' ? 3 : 1
      voz.gain.gain.setTargetAtTime(Math.min(.23, r.velocidad * .48), c.currentTime, .012)
      voz.pan.pan.setTargetAtTime(paneo(r.posicion), c.currentTime, .02)
    }
  }
  victoria(primera: boolean) {
    const salida = this.intento?.canales.get('interfaz'), muestra = this.musica?.respuesta(primera)
    if (!salida || !muestra || !this.preferencias.audio || !this.preferencias.volumenes.interfaz) return
    const c = salida.context
    const voz = c.createBufferSource()
    voz.buffer = muestra
    const ganancia = c.createGain()
    ganancia.gain.value = .58
    voz.connect(ganancia).connect(salida)
    voz.onended = () => {
      voz.disconnect()
      ganancia.disconnect()
      if (this.frase === voz) this.frase = undefined
    }
    // Replays keep the final note of the original per-track sample.
    const desde = primera ? 0 : .48
    this.frase = voz
    this.finFrase = c.currentTime + muestra.duration - desde
    voz.start(c.currentTime, desde)
  }
  resultado() {
    if (!this.intento) { this.enPrueba = false; return }
    for (const voz of this.rodando.values()) voz.source.stop()
    this.rodando.clear()
    if (!this.musica) return
    const ctx = this.intento.ctx, fin = Math.max(this.ultimoContacto + .35, this.finFrase)
    if (fin <= ctx.currentTime) { this.musica.mezclar(false); return }
    // Release the music duck on the table's clock: a history pause can extend the victory tail.
    const aviso = ctx.createConstantSource()
    this.finDeEfectos = aviso
    aviso.onended = () => { this.finDeEfectos = undefined; this.musica?.mezclar(false) }
    aviso.start()
    aviso.stop(fin)
  }
  limpiar() {
    if (this.finDeEfectos) {
      this.finDeEfectos.onended = null
      this.finDeEfectos.stop()
      this.finDeEfectos = undefined
    }
    this.frase?.stop()
    this.frase = undefined
    this.finFrase = -Infinity
    for (const [tono, voz] of this.voces) {
      if (voz.intento) { voz.parar(); this.voces.delete(tono) }
    }
    for (const voz of this.rodando.values()) voz.source.stop()
    this.rodando.clear()
    this.contactos.clear()
    this.ultimoContacto = -Infinity
    if (this.enPrueba) this.musica?.mezclar(false)
    this.enPrueba = false
  }
  visible(v: boolean, pausaIntento: boolean) {
    this.visibleAhora = v
    this.pausaIntento = pausaIntento
    this.intento?.activar(v && !pausaIntento)
    this.sesion?.activar(v)
    this.musica?.visible(v)
  }
  cerrar() {
    for (const salida of [this.intento, this.sesion]) {
      if (salida) void salida.ctx.close().catch(() => {})
    }
  }
}
