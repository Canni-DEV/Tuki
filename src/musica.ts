// Measured at -15.2 and -15.7 LUFS integrated. Match both at -16.7 LUFS before mixing.
const pistas = [
  { archivo: 'Pregunta y Respuesta.mp3', respuesta: 'victoria-pregunta.wav', ajusteDb: -1.5 },
  { archivo: 'Una ficha mas.mp3', respuesta: 'victoria-ficha.wav', ajusteDb: -1 },
]
const remate = 'remate-la-menor.wav'
const muestras = [remate, ...pistas.map(p => p.respuesta)]

const respuestas = new Map<string, AudioBuffer>()
let carga: Promise<void> | undefined

export function precargarRespuestas() {
  if (typeof OfflineAudioContext === 'undefined' || respuestas.size === muestras.length) return
  carga ??= (async () => {
    // Decode in the background. Loading audio never gates entry into a table.
    const decoder = new OfflineAudioContext(1, 1, 24000)
    await Promise.allSettled(muestras.filter(respuesta => !respuestas.has(respuesta)).map(async respuesta => {
      const r = await fetch(import.meta.env.BASE_URL + 'music/' + respuesta, { signal: AbortSignal.timeout(15000) })
      if (!r.ok) throw new Error(respuesta)
      respuestas.set(respuesta, await decoder.decodeAudioData(await r.arrayBuffer()))
    }))
  })().catch(() => {}).finally(() => { carga = undefined })
  return carga
}

/** One transport for the entire session. Track trim and gameplay fades never change the user's fader. */
export class Musica {
  private elemento = new Audio()
  private pista = 0
  private fallidas = new Set<number>()
  private ajuste: GainNode
  private atenuacion: GainNode
  private cine?: { audio: HTMLAudioElement; ganancia: GainNode; fuente: MediaElementAudioSourceNode }[]
  private activa = false

  constructor(private ctx: AudioContext, salida: GainNode) {
    this.ajuste = ctx.createGain()
    this.atenuacion = ctx.createGain()
    ctx.createMediaElementSource(this.elemento).connect(this.ajuste).connect(this.atenuacion).connect(salida)
    this.elemento.addEventListener('ended', () => this.siguiente())
    this.elemento.addEventListener('error', () => {
      if (!this.elemento.error) return
      this.fallidas.add(this.pista)
      this.siguiente()
    })
    this.cargar()
  }

  respuesta(primera: boolean) { return respuestas.get(primera ? remate : pistas[this.pista].respuesta) }

  private cargar() {
    const { archivo, ajusteDb } = pistas[this.pista]
    this.ajuste.gain.value = 10 ** (ajusteDb / 20)
    this.elemento.src = import.meta.env.BASE_URL + 'music/' + encodeURIComponent(archivo)
  }
  private siguiente() {
    if (this.fallidas.size === pistas.length) return
    const otra = (this.pista + 1) % pistas.length
    this.pista = this.fallidas.has(otra) ? this.pista : otra
    this.cargar()
    this.visible(!document.hidden)
  }
  visible(visible: boolean) {
    this.activa = visible
    if (this.cine) {
      this.elemento.pause()
      for (const { audio, ganancia } of this.cine) {
        if (!visible) audio.pause()
        else if (audio.paused && ganancia.gain.value > 0) void audio.play().catch(() => {})
      }
      return
    }
    if (!visible) this.elemento.pause()
    else if (this.elemento.paused && this.fallidas.size < pistas.length) {
      // A blocked play can be retried on the next gesture. Media errors advance via the error event.
      void this.elemento.play().catch(() => {})
    }
  }
  mezclar(enPrueba: boolean) {
    const ahora = this.ctx.currentTime
    const gain = this.atenuacion.gain
    const actual = gain.value
    gain.cancelScheduledValues(ahora)
    gain.setValueAtTime(actual, ahora)
    gain.linearRampToValueAtTime(enPrueba ? 10 ** (-12 / 20) : 1, ahora + (enPrueba ? .15 : .8))
  }

  pelicula(progreso?: number) {
    if (progreso === undefined) {
      if (!this.cine) return
      for (const { audio, fuente, ganancia } of this.cine) {
        audio.pause()
        fuente.disconnect()
        ganancia.disconnect()
        audio.removeAttribute('src')
        audio.load()
      }
      this.cine = undefined
      this.visible(this.activa)
      return
    }
    if (!this.cine) {
      this.elemento.pause()
      this.cine = pistas.map(({ archivo }) => {
        const audio = new Audio(import.meta.env.BASE_URL + 'music/' + encodeURIComponent(archivo))
        audio.loop = true
        const fuente = this.ctx.createMediaElementSource(audio), ganancia = this.ctx.createGain()
        ganancia.gain.value = 0
        fuente.connect(ganancia).connect(this.atenuacion)
        return { audio, fuente, ganancia }
      })
    }
    const k = Math.max(0, Math.min(1, (progreso-.48)/.04))*Math.PI/2
    for (const [i,{ audio,ganancia }] of this.cine.entries()) {
      const peso = i ? Math.sin(k) : Math.cos(k)
      const volumen = .76 * peso * 10 ** (pistas[i].ajusteDb/20)
      ganancia.gain.setTargetAtTime(volumen, this.ctx.currentTime, .06)
      if (this.activa && peso > .001 && audio.paused) void audio.play().catch(() => {})
    }
  }
}
