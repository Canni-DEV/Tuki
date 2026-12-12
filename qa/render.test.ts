import { describe,it,expect,vi,afterEach } from 'vitest'
import * as THREE from 'three'
import { PresentacionRender } from '../src/render/presentacion'
import { habilitable,resumir } from '../src/render/metricas'
import { leer,guardar,sincronizar } from '../src/progreso'
import { segmentosBucle } from '../render/fotorealista/src/lineas'
import { Mesa } from '../src/scene'
import type { Espacio } from '../src/espacio'
import { baseMesa } from '../src/mesas'
import { assemblies } from '../src/shapes'
import type { PiezaColocada } from '../src/types'

afterEach(()=>vi.unstubAllGlobals())

it('anima las partes fijas y editables, restituye el reposo y renueva las referencias al cambiar de modelo', async () => {
  vi.stubGlobal('location', { search: '' })
  const nivel = baseMesa('Mecanismos')
  nivel.fijos.push(
    { id: 'puente', activo: 'drawbridge', rol: 'mecanismo', apoyo: 'tablero', posicion: [0, 0, .1], giroY: 0 },
    { id: 'compuerta', activo: 'shutter', rol: 'mecanismo', apoyo: 'tablero', posicion: [0, 0, -.1], giroY: 0 },
  )
  const mesa = new Mesa({ oscuro: false, invalidar() {}, actualizarLuz() {}, height: 600, vista: { alto: .4 },
    camera: new THREE.OrthographicCamera() } as unknown as Espacio, nivel)
  // Los nodos de Three.js se comportan igual sin cargar las mallas GLB ni crear un contexto WebGL.
  function modelo(activo: string, ...herrajes: string[]) {
    const root = new THREE.Group()
    for (const nombre of [...(assemblies[activo] ?? []).map(p => p.key), ...herrajes]) {
      const hijo = new THREE.Group()
      hijo.name = nombre
      root.add(hijo)
    }
    mesa['loaded'].set(activo, root)
  }
  modelo('table')
  modelo('drawbridge', 'pasador')
  modelo('shutter', 'pinon')
  modelo('springplate0', 'resorte')
  for (const lastre of [12, 24]) modelo('lift' + lastre, 'cuerda-0', 'polea-0', 'cuerda-1', 'polea-1')
  const piezas: PiezaColocada[] = [
    { id: 'placa', tipo: 'placa', posicion: [.1, 0, 0], giroY: 90, apoyo: 'tablero' },
    { id: 'elevador', tipo: 'elevador', posicion: [-.1, 0, 0], giroY: 0, apoyo: 'tablero' },
  ]
  const parte = (nombre: string) => mesa.grupo.getObjectByName(nombre)!
  const poses: NonNullable<Parameters<Mesa['dibujar']>[4]> = new Map()
  poses.set('puente/leaf', { p: [0, .005, .1], q: [0, 0, 0, 1] })
  poses.set('compuerta/slider', { p: [-.021, .0004, -.1], q: [0, 0, 0, 1] })
  poses.set('placa/head', { p: [.1, .021, 0], q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] })
  poses.set('elevador/platform', { p: [-.122, .1, 0], q: [0, 0, 0, 1] })
  poses.set('elevador/weight', { p: [-.076, .044, 0], q: [0, 0, 0, 1] })
  try {
    await mesa['montar']()
    mesa.dibujar(piezas, null, [], null)
    const vieja = parte('cuerda-1')
    const mover = vi.spyOn(parte('head').position, 'fromArray')
    mesa.dibujar(piezas, null, [], null)
    expect(mover).not.toHaveBeenCalled()
    mover.mockRestore()
    mesa.dibujar(piezas, null, [], null, poses)
    expect(parte('pasador').position.x).toBeCloseTo(.024, 8)
    expect(parte('pinon').rotation.z).toBeCloseTo(-6, 8)
    expect(parte('resorte').scale.y).toBeCloseTo(.021, 8)
    expect(parte('resorte').quaternion.y).toBeCloseTo(0, 8)
    expect(parte('cuerda-0').scale.y).toBeCloseTo(.057, 8)
    expect(parte('polea-0').rotation.y).toBeCloseTo(.088 / .007, 8)
    expect(vieja.scale.y).toBeCloseTo(.104, 8)
    mesa.dibujar(piezas, null, [], null)
    expect(parte('pasador').position.x).toBeCloseTo(.017, 8)
    expect(parte('pinon').rotation.z).toBeCloseTo(0, 8)
    expect(parte('resorte').scale.y).toBeCloseTo(.014, 8)
    expect(parte('polea-0').rotation.y).toBeCloseTo(0, 8)
    expect(vieja.scale.y).toBeCloseTo(.016, 8)
    // Un cambio de pose conserva la instancia, pero cambia su punto de reposo.
    const desplazada: PiezaColocada = { ...piezas[1], posicion: [-.2, 0, 0] }
    mesa.dibujar([desplazada], null, [], null)
    expect(parte('cuerda-1')).toBe(vieja)
    expect(vieja.parent!.position.x).toBe(-.2)
    const nueva: PiezaColocada = { ...piezas[1], configuracion: { clase: 'elevador', modo: 'cable', lastre: 24 } }
    mesa.dibujar([nueva], null, [], null, poses)
    expect(parte('cuerda-1')).not.toBe(vieja)
    expect(parte('cuerda-1').scale.y).toBeCloseTo(.092, 8)
    expect(vieja.scale.y).toBeCloseTo(.016, 8)
    expect(mesa.grupo.getObjectByName('head')).toBeUndefined()
    mesa.dibujar([], null, [], null)
    expect(mesa.grupo.getObjectByName('platform')).toBeUndefined()
  } finally { mesa.dispose() }
})

describe('contrato entre renderizadores',()=>{
  it('actualiza las matrices una vez al presentar la partida y de inmediato para la cámara y la edición', async () => {
    vi.stubGlobal('location', { search: '' })
    vi.stubGlobal('devicePixelRatio', 1)
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera()
    const mesa = new Mesa({ scene, camera, oscuro: false, invalidar() {}, actualizarLuz() {},
      height: 600, vista: { alto: .4 } } as unknown as Espacio, baseMesa('Matrices'))
    const ficha = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    ficha.name = 'ficha'
    ficha.position.y = .025
    mesa['loaded'].set('table', new THREE.Group())
    mesa['loaded'].set('domino', new THREE.Group().add(ficha))
    const piezas: PiezaColocada[] = [{ id: 'pieza', tipo: 'domino', posicion: [.1, 0, 0], giroY: 0, apoyo: 'tablero' }]
    const poses = (x: number): NonNullable<Parameters<Mesa['dibujar']>[4]> =>
      new Map([['pieza', { p: [x, 0, 0], q: [0, 0, 0, 1] }]])
    const animar = (x: number) => mesa.dibujar(piezas, null, [], null, poses(x), [], 'alRenderizar')
    try {
      await mesa['montar']()
      scene.add(mesa.grupo)
      mesa.grupo.position.x = 1
      mesa.dibujar(piezas, null, [], null, poses(.2))
      const malla = mesa.grupo.getObjectByName('ficha')!
      const posicion = () => new THREE.Vector3().setFromMatrixPosition(malla.matrixWorld).toArray()
      expect(posicion()).toEqual([1.2, .025, 0])
      const actualizar = vi.spyOn(mesa.grupo, 'updateMatrixWorld')
      animar(.3)
      scene.updateMatrixWorld() // WebGLRenderer
      expect(actualizar).toHaveBeenCalledTimes(1)
      expect(posicion()).toEqual([1.3, .025, 0])
      actualizar.mockClear()
      animar(.4)
      const cuadro = new PresentacionRender().capture(scene, camera, 800, 600, false)
      expect(actualizar).toHaveBeenCalledTimes(1)
      expect(posicion()).toEqual([1.4, .025, 0])
      expect(cuadro.objects.find(o => o.id === malla.uuid)).toMatchObject({
        matrix: malla.matrixWorld.toArray(), castShadow: true, receiveShadow: true,
      })
      mesa.dibujar(piezas, null, [], null)
      expect(posicion()).toEqual([1.1, .025, 0])
      scene.matrixWorldAutoUpdate = false
      animar(.5)
      expect(posicion()).toEqual([1.5, .025, 0])
      scene.matrixWorldAutoUpdate = true
      mesa.grupo.removeFromParent()
      animar(.6)
      expect(posicion()).toEqual([1.6, .025, 0])
    } finally { mesa.dispose(); ficha.geometry.dispose(); ficha.material.dispose() }
  })

  it('describe la proyección real para que WebGPU conserve rayos, profundidad y transmisión',()=>{
    vi.stubGlobal('devicePixelRatio',1)
    const p=new PresentacionRender(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(30,16/9,.001,20)
    camera.position.set(.2,.3,.4);camera.lookAt(0,0,0)
    const frame=p.capture(scene,camera,1600,900,false)
    expect(frame.camera).toMatchObject({type:'perspective',fov:30,aspect:16/9,zoom:1})
    expect(frame.camera.projection).toEqual(camera.projectionMatrix.toArray())
    expect(frame.camera.matrix).toEqual(camera.matrixWorld.toArray())
    expect(p.capture(scene,new THREE.OrthographicCamera(),1600,900,false).camera.type).toBe('orthographic')
  })
  it('conserva el cierre del aro de selección al convertir LineLoop a segmentos WebGPU',()=>{
    const geometry={id:'aro',attributes:{position:{array:new Float32Array(12),itemSize:3,normalized:false}},
      index:{array:new Uint16Array([3,2,1,0]),itemSize:1,normalized:false},groups:[],drawRange:{start:1,count:3}}
    const converted=segmentosBucle(geometry)
    expect([...converted.index!.array]).toEqual([2,1,1,0,0,2])
    expect([...geometry.index.array]).toEqual([3,2,1,0])
    expect(segmentosBucle(geometry)).toBe(converted)
  })
  it('copia geometría y matrices sin modificar los recursos originales; conserva su revisión',()=>{
    vi.stubGlobal('devicePixelRatio',2)
    const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,10)
    const geometry=new THREE.BoxGeometry(),material=new THREE.MeshStandardMaterial({color:0x765432})
    const mesh=new THREE.Mesh(geometry,material),parent=new THREE.Group()
    parent.userData.tukiAsset='launcher-base';parent.position.x=2;mesh.position.y=3;parent.add(mesh)
    const mesa=new THREE.Group();mesa.userData.estacion=mesa.uuid;mesa.add(parent);scene.add(mesa)
    const presentation=new PresentacionRender(),first=presentation.capture(scene,camera,800,600,false)
    expect(first.objects[0].asset).toBe('launcher-base')
    expect(first.objects[0].estacion).toBe(mesa.uuid)
    expect(first.objects[0].matrix.slice(12,15)).toEqual([2,3,0])
    const captured=first.objects[0].geometry!,positions=geometry.getAttribute('position')
    expect(captured.attributes.position.array).not.toBe(positions.array)
    const original=captured.attributes.position.array[0]
    positions.setX(0,9);positions.needsUpdate=true
    const second=presentation.capture(scene,camera,800,600,true)
    expect(captured.attributes.position.array[0]).toBe(original)
    expect(second.objects[0].geometry!.id).not.toBe(captured.id)
    expect(second.objects[0].geometry!.attributes.position.array[0]).toBe(9)
    expect(mesh.material).toBe(material);expect(material.color.getHex()).toBe(0x765432)
    const initialColor=first.objects[0].materials[0].color.slice()
    material.color.setHex(0xff0000)
    const recolored=presentation.capture(scene,camera,800,600,false)
    expect(recolored.objects[0].materials[0].color).toEqual([1,0,0])
    expect(first.objects[0].materials[0].color).toEqual(initialColor)
    expect(first.camera.matrix).not.toBe(camera.matrixWorld.elements)
    parent.visible=false
    expect(presentation.capture(scene,camera,800,600,false).objects).toEqual([])
  })
})
describe('habilitación por estabilidad',()=>{
  it('rechaza latencias sostenidas y mediciones inválidas, aunque el promedio sea atractivo',()=>{
    expect(habilitable(Array(300).fill(16.7))).toBe(true)
    expect(habilitable(Array(150).fill(33.3))).toBe(false)
    expect(habilitable([...Array(296).fill(6.9),100,100,100,100])).toBe(false)
    expect(habilitable(Array(100).fill(7))).toBe(false)
    expect(habilitable([...Array(300).fill(7),NaN])).toBe(false)
    expect(resumir([]).p95).toBe(null)
  })
})
describe('preferencias visuales',()=>{
  const storage=()=>{const values=new Map<string,string>();return {values,getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v)}}}
  it('conserva la proyección al recargar y sincroniza otras pestañas sin perder ediciones locales',()=>{
    const s=storage();const fuente=()=>s
    const p=leer(fuente);expect(p.proyeccionCamara).toBe('ortografica')
    p.proyeccionCamara='perspectiva';guardar(p,fuente)
    expect(leer(fuente).proyeccionCamara).toBe('perspectiva')
    const remote=leer(fuente);remote.proyeccionCamara='ortografica';guardar(remote,fuente);sincronizar(p,fuente)
    expect(p.proyeccionCamara).toBe('ortografica')
    p.proyeccionCamara='perspectiva';remote.apariencia='oscuro';guardar(remote,fuente);sincronizar(p,fuente)
    expect(p.proyeccionCamara).toBe('perspectiva');expect(p.apariencia).toBe('oscuro')
    s.setItem('tuki.v1.preferencias.proyeccionCamara','"invalida"');expect(leer(fuente).proyeccionCamara).toBe('ortografica')
  })
  it('mantiene Actual para perfiles anteriores o datos inválidos y guarda campos independientes',()=>{
    const s=storage(),p=leer(()=>s)
    expect(p.visuales).toBe('actual');expect(p.calidadFotorealista).toBe('alta')
    p.visuales='fotorealista';guardar(p,()=>s)
    expect([...s.values.keys()]).toEqual(['tuki.v1.preferencias.visuales'])
    expect(leer(()=>s).visuales).toBe('fotorealista')
    s.setItem('tuki.v1.preferencias.visuales','"desconocido"')
    expect(leer(()=>s).visuales).toBe('actual')
  })
  it('preserva una edición local de calidad al sincronizar otra pestaña',()=>{
    const s=storage();const fuente=()=>s
    const local=leer(fuente),remote=leer(fuente);local.calidadFotorealista='equilibrada';remote.apariencia='oscuro';guardar(remote,fuente)
    sincronizar(local,fuente)
    expect(local.calidadFotorealista).toBe('equilibrada');expect(local.apariencia).toBe('oscuro')
    guardar(local,fuente);expect(leer(fuente).calidadFotorealista).toBe('equilibrada')
  })
})
