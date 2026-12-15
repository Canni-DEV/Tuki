import { MathUtils } from 'three'
import { leerCapitulo } from './archivo-cine'
import type { Sonido } from './audio'
import type { Vista } from './camara'
import { datosPerfil } from './datos-perfil'
import { ajustesDirector, consultar, interpolar } from './director'
import type { Espacio } from './espacio'
import { Preparador, type Toma } from './preparar-cine'
import { Lector } from './repeticion'
import type { Mesa } from './scene'
import { button, nOrden } from './ui'
import './pelicula.css'
export { consultar }

const claveDirector = 'tuki.v1.preferencias.director'
export const reducido = () => document.documentElement.dataset.reducido === 'true'
export const estable = () => reducido() || datosPerfil.getItem(claveDirector) === 'estable'
export function elegirPerfil(perfil: string) { datosPerfil.setItem(claveDirector,perfil) }

export function fotografiar(mesa: Mesa, lector: Lector, toma: Pick<Toma,'clip'|'armado'>, paso: number, sonido: Sonido, cine: boolean) {
  const paneo = (pos: [number,number,number]) => mesa.paneo(pos)
  lector.avanzar(paso,e => {
    sonido.evento(e,paneo)
    if (cine && e.tipo === 'victoria') mesa.iniciarReflejo(paso*toma.clip.paso*1000)
  })
  mesa.mostrarEstadosDispositivos(lector.estados,!cine)
  mesa.dibujar(toma.armado.piezas,null,[],null,lector.poses,toma.armado.conexiones,'alRenderizar')
  sonido.rodar(lector.rodaduras,paneo)
  if (cine) mesa.actualizarReflejo(paso*toma.clip.paso*1000,reducido(),paso>=toma.clip.fin)
}

// La velocidad pico del smoothstep es 1,5 veces su velocidad media.
function transicion(t: Toma, inicio: boolean) {
  const { general, claves } = t.plan
  const detalle = inicio ? claves[0] : claves.at(-1)!
  const giro = Math.hypot(detalle.azimut-general.azimut,detalle.elevacion-general.elevacion)
  return Math.max(inicio ? 1.1 : 1.6, 1.5*giro/MathUtils.degToRad(ajustesDirector.gradosSegundo))
}
const duracion = (t: Toma) => transicion(t,true) + t.plan.duracion + transicion(t,false)
export class Pelicula {
  private tomas: Toma[] = []
  private indice = 0
  private tiempo = 0
  private recorrido = 0
  private total = 0
  private anterior = 0
  private lector?: Lector
  private mesa?: Mesa
  private fijo = estable()
  private cambio?: { desde: Vista; inicio: number }
  private estado: 'preparando'|'viaje'|'accion'|'creditos'|'error' = 'preparando'
  private ocultar?: ReturnType<typeof setTimeout>
  private barra: HTMLElement
  private titulo: HTMLElement
  private selector: HTMLSelectElement
  private pausa = false
  private visible = true
  private signal: AbortSignal
  constructor(private espacio: Espacio, private sonido: Sonido, capa: HTMLElement, signal: AbortSignal,
    volver: () => void, audio: (alternar: boolean) => boolean) {
    this.signal = signal
    capa.innerHTML = '<section class="cine" aria-label="La vuelta de honor">' +
      '<div class="cine-titulo" role="status"></div>' +
      '<nav class="cine-barra" aria-label="Controles de la película">' +
      button('pausa','Pausar') + button('silenciar','Silenciar') +
      '<select aria-label="Cámara de la película"><option value="cinematica">Cinemática</option><option value="estable">Estable</option></select>' +
      button('omitir','Omitir')+'</nav></section>'
    this.barra = capa.querySelector('nav')!
    this.titulo = capa.querySelector('[role=status]')!
    this.selector = this.barra.querySelector('select')!
    this.selector.value = this.fijo ? 'estable' : 'cinematica'
    this.selector.disabled = reducido()
    this.selector.onchange = () => {
      elegirPerfil(this.selector.value)
      this.cambiarCamara()
    }
    this.control('silenciar').textContent = audio(false) ? 'Silenciar' : 'Activar sonido'
    this.control('pausa').disabled = true
    capa.addEventListener('click',ev => {
      const accion = (ev.target as Element).closest('button')?.dataset.action
      if (accion === 'omitir' || accion === 'salir') volver()
      if (accion === 'pausa') this.alternar()
      if (accion === 'silenciar') this.control('silenciar').textContent = audio(true) ? 'Silenciar' : 'Activar sonido'
      if (accion === 'otra') {
        this.sonido.limpiar()
        this.sonido.pelicula()
        this.recorrido = 0
        this.titulo.classList.remove('creditos')
        this.barra.hidden = false
        void this.ir(0)
      }
    },{signal})
    document.addEventListener('keydown',e => {
      this.mostrar()
      if (e.repeat || e.defaultPrevented) return
      if (e.key === 'Escape') { e.preventDefault(); volver() }
      if (e.code === 'Space' && !(e.target as HTMLElement).closest?.('button, select')) { e.preventDefault(); this.alternar() }
    },{signal})
    for (const tipo of ['pointermove','pointerdown','focusin']) document.addEventListener(tipo,()=>this.mostrar(),{signal})
    signal.addEventListener('abort',() => {
      clearTimeout(this.ocultar)
      espacio.pausarAnimaciones(false,'cine')
      sonido.pelicula()
      sonido.visible(!document.hidden && !espacio.contextoPerdido,false)
    },{ once:true })
  }
  private control(accion: string) { return this.barra.querySelector<HTMLButtonElement>('[data-action='+accion+']')! }
  private mostrar() {
    this.barra.classList.remove('oculta')
    clearTimeout(this.ocultar)
    this.ocultar = setTimeout(() => {
      if (!this.pausa && (this.estado === 'accion' || this.estado === 'viaje'))
        this.barra.classList.add('oculta')
    },3000)
  }
  private cambiarCamara() {
    const anterior = this.fijo
    this.fijo = estable()
    this.selector.disabled = reducido()
    this.selector.value = this.fijo ? 'estable' : 'cinematica'
    if (anterior !== this.fijo && this.estado === 'accion' && !reducido()) {
      const v = this.espacio.vista
      this.cambio = { desde:{ ...v, centro:v.centro.clone() }, inicio:this.tiempo }
    } else this.cambio = undefined
  }
  private alternar() {
    if (this.control('pausa').disabled || this.estado==='creditos') return
    this.pausa = !this.pausa
    this.control('pausa').textContent = this.pausa ? 'Continuar' : 'Pausar'
    this.sincronizar(this.visible)
    this.mostrar()
  }
  sincronizar(visible: boolean) {
    this.visible = visible
    this.anterior = 0
    this.espacio.pausarAnimaciones(this.pausa || !visible,'cine')
    this.sonido.visible(visible && !this.pausa,false)
  }
  private get aspecto() { return this.espacio.width / this.espacio.height }
  async preparar(ids: string[]) {
    const preparador = new Preparador(this.signal)
    try {
      for (const id of ids) {
        this.signal.throwIfAborted()
        this.titulo.textContent='Preparando la vuelta de honor · '+(this.tomas.length+1)+' de '+ids.length
        const { nivel, solucion, clip } = await leerCapitulo(id)
        const toma = await preparador.preparar(this.espacio,nivel,solucion.armado,clip)
        this.tomas.push(toma)
        this.total += duracion(toma)
      }
      this.signal.throwIfAborted()
      await this.ir(0)
    } catch (e) { this.error(e) }
    finally { preparador.cerrar() }
  }
  private error(e: unknown) {
    if (this.signal.aborted) return
    this.estado='error'
    this.titulo.hidden=false
    this.titulo.textContent='No se pudo preparar la vuelta de honor. '+(e as Error).message
    this.control('pausa').disabled=true
    this.control('omitir').textContent='Volver a Desafíos'
    this.barra.classList.remove('oculta')
  }
  private async ir(indice: number) {
    try {
      this.estado = 'viaje'
      this.indice = indice
      this.tiempo = 0
      this.cambio = undefined
      this.titulo.hidden = true
      this.control('pausa').disabled = false
      this.mesa?.terminarReflejo()
      this.mesa = undefined
      this.sonido.limpiar()
      this.sonido.pelicula(this.recorrido/this.total)
      const toma=this.tomas[indice]
      this.lector = new Lector(toma.clip)
      const vista = consultar(toma.plan,0,this.aspecto,true).vista
      const mesa = await this.espacio.mostrar('juego',toma.nivel,toma.armado,{
        vista, estable:this.fijo, poses:this.lector.posicionar(0),
      })
      if (this.signal.aborted || !mesa) return
      this.mesa = mesa
      this.estado = 'accion'
      this.titulo.textContent=[nOrden(toma.nivel), toma.nivel.nombre].filter(Boolean).join(' · ')
      this.titulo.hidden=false
      this.anterior=0
      if (!indice) this.mostrar()
    } catch (e) { this.error(e) }
  }
  private creditos() {
    this.estado = 'creditos'
    this.mesa?.terminarReflejo()
    this.sonido.limpiar()
    this.sonido.victoria(true)
    this.barra.hidden=true
    this.titulo.classList.add('creditos')
    this.titulo.hidden=false
    this.titulo.innerHTML='<h1>Tuki</h1><p>Por Canni-DEV</p><h2>Música</h2><p>Pregunta y Respuesta<br>Una ficha más</p>' +
      '<strong>Gracias por jugar.</strong><div>'+button('otra','Volver a ver','repetir','primary')+button('salir','Volver a Desafíos')+'</div>'
    this.titulo.querySelector('button')!.focus({preventScroll:true})
  }
  actualizar(t: number, avancePrueba?: number) {
    if (this.selector.disabled !== reducido() || this.fijo !== estable()) this.cambiarCamara()
    if (this.pausa || !this.visible) return
    if (this.estado !== 'accion') { this.espacio.render(t); return }
    const toma = this.tomas[this.indice]
    this.tiempo += avancePrueba ?? (this.anterior ? Math.min(.12, Math.max(0,t-this.anterior)/1000) : 0)
    this.anterior=t
    const presentacion = transicion(toma,true), salida = transicion(toma,false)
    const reloj = this.tiempo-presentacion
    this.titulo.hidden = reloj > .25
    const cuadro = consultar(toma.plan,reloj,this.aspecto,this.fijo)
    const apertura = Math.max(1-MathUtils.smoothstep(this.tiempo,0,presentacion),
      MathUtils.smoothstep(reloj-toma.plan.duracion,0,salida))
    let v = interpolar(cuadro.vista,consultar(toma.plan,0,this.aspecto,true).vista,apertura)
    if (this.cambio) {
      const k = MathUtils.smoothstep(this.tiempo-this.cambio.inicio,0,.95)
      v = interpolar(this.cambio.desde,v,k)
      if (k===1) this.cambio=undefined
    }
    this.espacio.aplicar(v)
    if (reloj>=0) fotografiar(this.mesa!,this.lector!,toma,cuadro.paso,this.sonido,true)
    this.sonido.pelicula(Math.min(1,(this.recorrido+this.tiempo)/this.total))
    this.espacio.render(t)
    if (this.tiempo >= duracion(toma)) {
      this.recorrido += duracion(toma)
      if (this.indice+1 === this.tomas.length) this.creditos()
      else void this.ir(this.indice+1)
    }
  }
  diagnostico() {
    return { estado:this.estado, indice:this.indice, total:this.tomas.length, pausa:this.pausa,
      tiempo:this.tiempo, fijo:this.fijo, visibilidad:this.tomas.map(t=>t.diagnostico) }
  }
}
