import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import { ordenPelicula } from '../src/archivo-cine'
import { configurarCamara } from '../src/camara'
import { consultar, planificar, type Volumen } from '../src/director'
import { campana, nivelPorId, variantes } from '../src/levels'
import { Grabador, Lector, type Repeticion } from '../src/repeticion'
import { initPhysics, Simulation, type SimEvent } from '../src/simulation'
import { perfil, type Armado } from '../src/types'

beforeAll(initPhysics)
it('intercala cada variante después de su mesa y conserva la campaña completa', () => {
  expect(ordenPelicula.filter(n=>!n.varianteDe)).toEqual(campana)
  for (const n of variantes) expect(ordenPelicula[ordenPelicula.indexOf(n)-1].id).toBe(n.varianteDe)
})
it.each(['recta','disparo','correo'])('reproduce %s desde el empujón hasta el reposo sin perder eventos', nombre => {
  const armado: Armado = JSON.parse(readFileSync(new URL('./fixtures/'+nombre+'.json',import.meta.url),'utf8')).armado
  const sim = new Simulation(nivelPorId(armado.nivel),armado)
  try {
    const grabador = new Grabador(sim,sim.poses()), eventos: SimEvent[] = []
    while (!sim.result && sim.tick < 36000) {
      const lote = sim.step()
      eventos.push(...lote)
      grabador.capturar(sim,sim.poses(),lote)
    }
    expect(sim.result).toBe('victoria')
    const clip = structuredClone(grabador.finalizar())
    expect(clip.victoria).toBe(eventos.find(e=>e.tipo==='victoria')!.paso)
    expect(clip.pasos).toContain(clip.victoria)
    expect(clip.pasos.at(-1)).toBe(sim.tick)
    expect(clip.poses.length).toBe(clip.cuerpos.length*7*clip.pasos.length)
    const lector = new Lector(clip), oidos: SimEvent[] = []
    for (const paso of [0,1.5,clip.victoria,clip.victoria,clip.fin]) lector.avanzar(paso,e=>oidos.push(e))
    expect(oidos).toEqual(eventos)
    for (const [id,{p}] of sim.poses()) {
      expect(new Vector3(...lector.poses.get(id)!.p).distanceTo(new Vector3(...p))).toBeLessThan(.000001)
    }
    for (const [id,estado] of sim.dispositivos.estados) expect(lector.estados.get(id)?.fase).toBe(estado.fase)
    expect(lector.posicionar(0).get('inicio')!.p).toEqual(Array.from(clip.poses.slice(clip.cuerpos.indexOf('inicio')*7,clip.cuerpos.indexOf('inicio')*7+3)))
  } finally { sim.dispose() }
})

const evento = (tipo: SimEvent['tipo'],a: string,b: string,paso: number): SimEvent =>
  ({tipo,a,b,paso,intento:1,fuerza:1,materialA:'',materialB:''})
const clip: Repeticion = {
  version:1, perfilFisico:perfil.id, paso:perfil.paso, fin:720, victoria:600,
  cuerpos:[], pasos:Uint32Array.of(0,720), poses:new Float32Array(), fases:[], rodaduras:[],
  eventos:[evento('empujon','inicio','',0),evento('activo','inicio','p',80),
    evento('llave','p','lejos',320),evento('activo','lejos','meta',590),evento('victoria','meta','',600)],
}
const caja = (id: string,x: number): Volumen => ({id,min:[x-.01,0,-.01],max:[x+.01,.05,.01]})
const volumenes = [caja('inicio',-.3),caja('p',-.25),caja('lejos',.25),caja('meta',.30)]
it.each([16/9,9/16])('anticipa un relevo lejano, reúne los focos y recupera el detalle a %s', aspecto => {
  const plan=planificar(clip,volumenes,aspecto,0)
  const ver=(paso: number, fija=false) => consultar(plan,paso,aspecto,fija,'paso').vista
  expect(ver(310).alto).toBeGreaterThan(ver(0).alto*1.5)
  expect(ver(310).alto).toBeGreaterThan(ver(720).alto*1.5)
  expect(ver(0,true)).toEqual(ver(720,true))
  expect(consultar(plan,plan.duracion,aspecto).paso).toBe(clip.fin)
  expect(plan.duracion).toBeGreaterThan(clip.fin*clip.paso)
  const camara=new PerspectiveCamera()
  for (const c of plan.claves) {
    configurarCamara(camara,ver(c.paso),1000*aspecto,1000)
    for (const obj of c.objetivos) {
      const p=new Vector3(...obj.p).project(camara)
      expect(Math.max(Math.abs(p.x),Math.abs(p.y))).toBeLessThan(1)
    }
  }
})
it('un obstáculo entre la lente y la acción cambia la dirección sin saltos angulares', () => {
  const obstaculo: Volumen = { id:'libro',min:[-.37,0,.03],max:[-.20,.26,.06] }
  const a=planificar(clip,volumenes,1.5,0), b=planificar(clip,[...volumenes,obstaculo],1.5,0)
  expect(b.claves[0].azimut !== a.claves[0].azimut || b.claves[0].elevacion !== a.claves[0].elevacion).toBe(true)
  for (let i=1;i<b.claves.length;i++) {
    const c=b.claves[i], previa=b.claves[i-1]
    expect(Math.hypot(c.azimut-previa.azimut,c.elevacion-previa.elevacion)).toBeLessThanOrEqual((c.tiempo-previa.tiempo)*35*Math.PI/180+1e-8)
  }
})
