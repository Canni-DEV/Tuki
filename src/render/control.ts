import type { Espacio } from '../espacio'
import type { Calidad, ModuloVisual, SesionVisual } from './contrato'
import { PresentacionRender } from './presentacion'
import { estadoIconos, prepararIconos } from '../precarga'
import { aprobaciones, perfilRecomendado, perfiles, type InformeSondeo } from './aprobacion'

export interface EstadoVisual { active: boolean; busy: boolean; message: string; quality: Calidad; report?: unknown; qualification?: 'saved'|'measured' }
async function compatible(): Promise<GPUAdapter | string> {
  if (!isSecureContext || !navigator.gpu) return 'Este navegador no tiene WebGPU disponible. Podés seguir usando Default.'
  try {
    const adapter = await navigator.gpu.requestAdapter({powerPreference:'high-performance'})
    if (!adapter)
      return 'Este dispositivo no reúne los requisitos de Calidad.'
    return adapter
  } catch { return 'No se pudo acceder a WebGPU. Podés volver a comprobarlo.' }
}

export class ControlVisual {
  state: EstadoVisual = {active:false,busy:false,message:'',quality:'alta'}
  private generation = 0
  private abort?: AbortController
  private session?: SesionVisual
  private canvas?: HTMLCanvasElement
  private presentation = new PresentacionRender()
  constructor(private space: Espacio, private pause: (paused:boolean)=>void, private changed: (state:EstadoVisual)=>void) {}
  private notify(values: Partial<EstadoVisual>) { Object.assign(this.state,values); this.changed({...this.state}) }
  private frame() { return this.presentation.capture(this.space.scene,this.space.camera,this.space.width,this.space.height,this.space.oscuro) }
  private draw() {
    try { this.session?.update(this.frame()); this.session?.render() }
    catch (error) { this.fail(error instanceof Error ? error.message : String(error)) }
  }
  private fail(reason: string) {
    this.stop(); this.notify({message:reason+' Se activó Default para esta sesión.'})
  }
  async activate(quality: Calidad, repeat = false): Promise<boolean> {
    this.stop(); const generation = this.generation, abort = new AbortController(); this.abort = abort
    this.notify({busy:true,message:'Comprobando compatibilidad…',quality,report:undefined,qualification:undefined})
    this.pause(true)
    const timeout=setTimeout(()=>{if(generation===this.generation)this.fail('La preparación de Calidad tardó demasiado. Podés reintentar.')},120000)
    try {
      const adapter = await compatible(); abort.signal.throwIfAborted()
      if(typeof adapter==='string') throw new Error(adapter)
      this.notify({message:'Preparando materiales e iluminación…'})
      const module = await import(/* @vite-ignore */ `${import.meta.env.BASE_URL}fotorealista/runtime/index.js`) as ModuloVisual
      abort.signal.throwIfAborted()
      let sessionQuality: Calidad | undefined
      let probeFailure: AbortController | undefined
      const create=async(q:Calidad, signal=abort.signal)=>{
        const canvas=document.createElement('canvas')
        this.canvas?.remove();this.canvas=canvas
        this.session?.dispose();this.session=undefined;sessionQuality=undefined
        canvas.dataset.render='fotorealista';canvas.setAttribute('aria-hidden','true')
        Object.assign(canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none',visibility:'hidden'})
        this.space.canvas.parentElement!.insertBefore(canvas,this.space.canvas.nextSibling)
        const session=await module.create({canvas,backend:'webgpu',quality:q,effect:'contacto',signal,resourceURL:`${import.meta.env.BASE_URL}fotorealista/recursos/`,
          onFailure:reason=>{
            if(generation!==this.generation || canvas!==this.canvas) return
            if(probeFailure) probeFailure.abort(new Error(reason))
            else queueMicrotask(()=>{if(generation===this.generation && canvas===this.canvas)this.fail(reason)})
          }})
        if(signal.aborted){session.dispose();canvas.remove();signal.throwIfAborted()}
        this.session=session;sessionQuality=q;return session
      }
      let check=aprobaciones.read()
      const measured=repeat||!check?.profiles[quality]
      if(measured) {
        const {prepararSondeo,FalloDibujo}=await import('./sondeo')
        const results={} as Record<Calidad,InformeSondeo>
        const alOcultar=()=>{if(document.hidden)abort.abort(new Error('Volvé a la pestaña y repetí la comprobación.'))}
        document.addEventListener('visibilitychange',alOcultar)
        let mesa: Awaited<ReturnType<typeof prepararSondeo>> | undefined
        try {
          alOcultar()
          abort.signal.throwIfAborted()
          mesa=await prepararSondeo(this.space,abort.signal)
          for(const q of perfiles) {
            abort.signal.throwIfAborted()
            const nombre=q==='alta'?'Alta':'Equilibrada'
            this.notify({message:`Preparando perfil ${nombre}…`})
            probeFailure=new AbortController()
            const signal=AbortSignal.any([abort.signal,probeFailure.signal])
            try {
              const session=await create(q,signal)
              results[q]=await mesa.probar(session,signal,message=>this.notify({message:`${nombre} · ${message}`}))
              signal.throwIfAborted()
            } catch(error) {
              abort.signal.throwIfAborted()
              const failure=probeFailure.signal.reason ?? error
              if(!probeFailure.signal.aborted && !(failure instanceof FalloDibujo)) throw error
              results[q]={accepted:false,error:failure.message || 'El perfil falló al dibujar.'}
            }
          }
        } finally {
          probeFailure=undefined
          document.removeEventListener('visibilitychange',alOcultar)
          mesa?.dispose()
        }
        abort.signal.throwIfAborted()
        // Commit both results together. A cancelled retest retains the previous check.
        aprobaciones.save(results);check=aprobaciones.read()
      }
      const recommended=check && perfilRecomendado(check.profiles)
      const selected=measured && !repeat && quality==='alta' ? recommended :
        check?.profiles[quality]?.accepted ? quality : recommended
      if(!selected)throw new Error('La comprobación no habilitó ningún perfil de Calidad. Podés repetirla voluntariamente desde Preferencias.')
      const report=check!.profiles[selected]
      this.notify({quality:selected})
      this.notify({report,qualification:measured?'measured':'saved',message:'Preparando tu mesa…'})
      abort.signal.throwIfAborted()
      const session=sessionQuality===selected?this.session!:await create(selected)
      session.update(this.frame())
      await session.compile()
      abort.signal.throwIfAborted()
      session.render()
      const mesa = this.space.mesaVisual
      await Promise.all([session.waitForGPU(), mesa && !this.space.esVisor && prepararIconos(selected, mesa.nivel)])
      abort.signal.throwIfAborted()
      if(generation!==this.generation||!this.session)return false
      this.space.renderAlternativo=()=>this.draw()
      this.space.calentarAlternativo=async (scene,camera,vigente)=>{
        try {
          const frame=this.presentation.capture(scene,camera,this.space.width,this.space.height,this.space.oscuro)
          await session.calentarDestino(frame, vigente)
        } catch (error) {
          if (generation===this.generation) this.fail(String(error))
        }
      }
      this.space.invalidar()
      // Reveal only a completed player frame. Intro time is still paused here.
      this.canvas!.style.visibility='visible'
      this.space.perfilMiniaturas=selected
      this.space.canvas.dispatchEvent(new Event('miniaturasvisuales'))
      this.notify({busy:false,active:true,message:`Calidad lista en ${selected==='alta'?'Alta':'Equilibrada'}.`})
      this.pause(false);return true
    } catch(error) {
      if(generation===this.generation) this.fail(error instanceof Error?error.message:String(error))
      return false
    } finally {clearTimeout(timeout)}
  }
  statistics() {return { ...this.state, check:aprobaciones.read(), renderer:this.session?.statistics(),
    ...(this.state.active ? estadoIconos(this.state.quality) : {thumbnails:0,thumbnailError:''}) }}
  simulateDeviceLoss() { this.session?.simulateDeviceLoss() }
  stop() {
    this.generation++;this.abort?.abort(new DOMException('Preparación cancelada.','AbortError'));this.abort=undefined
    this.space.renderAlternativo=undefined;this.session?.dispose();this.session=undefined
    this.space.calentarAlternativo=undefined;this.space.perfilMiniaturas='actual'
    this.space.canvas.dispatchEvent(new Event('miniaturasvisuales'))
    this.canvas?.remove();this.canvas=undefined;this.space.invalidar();this.pause(false)
    this.notify({active:false,busy:false,message:''})
  }
}
