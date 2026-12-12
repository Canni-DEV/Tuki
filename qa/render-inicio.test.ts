import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { anticiparModelo, loadModel } from '../src/modelos'
import { Espacio } from '../src/espacio'
import { Mesa } from '../src/scene'
import { baseMesa } from '../src/mesas'
import { ControlVisual } from '../src/render/control'
import * as animacionPortada from '../src/portada'
import { pieceAsset, tipos } from '../src/types'
import { readFileSync } from 'node:fs'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('cede una descarga en curso al destino elegido y descarta el parseo de un destino abandonado', async () => {
  let responder!: (response: Response) => void
  const fetch = vi.fn(() => new Promise<Response>(resolve => { responder = resolve }))
  vi.stubGlobal('fetch', fetch)
  const scene = new THREE.Group()
  const parse = vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockResolvedValue({ scene } as GLTF)
  let vigente = true
  const abandonada = anticiparModelo('mesa-descartada-de-qa', () => vigente)
  vigente = false
  responder(new Response(new ArrayBuffer(8)))
  await abandonada
  expect(parse).not.toHaveBeenCalled()

  const precarga = anticiparModelo('pieza-compartida-de-qa', () => true)
  const apertura = loadModel('pieza-compartida-de-qa')
  responder(new Response(new ArrayBuffer(8)))
  expect(await apertura).toBe(scene)
  await precarga
  expect(parse).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledTimes(2)
})

function presentation() {
  vi.stubGlobal('document', { documentElement: { dataset: { reducido: 'false' } } })
  const fila = Array.from({ length: animacionPortada.cantidadPortada }, () => new THREE.Group())
  animacionPortada.dibujarPortada(fila, 0)
  // No GPU context is needed to exercise the real presentation clock and clip player.
  const space = Object.assign(Object.create(Espacio.prototype), {
    actual: { id: 'inicio' }, animacionPortada, fila, canvas: new EventTarget(), pausasAnimacion: new Set(), inicioPausa: 0,
    finCaida: false, sucia: true, renderer: { render: vi.fn() },
  }) as Espacio
  return { space, fila, pose: () => fila.map(p => [...p.position.toArray(), ...p.quaternion.toArray()]) }
}

it('redibuja una mesa quieta una sola vez en Default si Calidad falla durante el dibujo', () => {
  vi.stubGlobal('devicePixelRatio', 1)
  const { space } = presentation()
  const camera = new THREE.OrthographicCamera()
  Object.assign(space, { actual: { id: 'recta' }, scene: new THREE.Scene(), ortografica: camera })
  const control = new ControlVisual(space, vi.fn(), vi.fn())
  const session = { update: vi.fn(), render: () => { throw new Error('Falló el dibujo') }, dispose: vi.fn() }
  Object.assign(control, { session })
  space.renderAlternativo = () => control['draw']()

  space.render(100)
  expect(control.state.message).toContain('Falló el dibujo')
  expect(session.dispose).toHaveBeenCalledTimes(1)
  expect(space.renderer.render).not.toHaveBeenCalled()
  space.render(116)
  expect(space.renderer.render).toHaveBeenCalledWith(space.scene, camera)
  space.render(132)
  expect(space.renderer.render).toHaveBeenCalledTimes(1)
})

describe('tiempo de presentación durante la preparación visual', () => {
  it('descarta la precarga al navegar y la completa si se vuelve a elegir el mismo destino', async () => {
    const { space } = presentation()
    document.documentElement.dataset.reducido = 'true'
    const nivel = baseMesa('Interrumpida')
    const scene = new THREE.Scene(), grupo = new THREE.Group()
    const mesa = { nivel, grupo, preparar: vi.fn(), dibujar: vi.fn(), muestrasDeEdicion: () => new THREE.Group() }
    const vista = { centro: new THREE.Vector3(), azimut: 0, elevacion: .55, alto: .4 }
    const dibujar = vi.fn()
    Object.assign(space.renderer, { getRenderTarget: () => null, setRenderTarget: vi.fn() })
    Object.assign(space, {
      actual: { id: nivel.id, grupo, mesa }, scene, vista, solicitud: 0, width: 800, height: 600,
      ortografica: new THREE.OrthographicCamera(), encuadreInicial: () => vista, actualizarLuz: vi.fn(),
      aplicar: () => space.invalidar(), renderAlternativo: dibujar,
    })
    let primera!: () => boolean
    const calentar = vi.fn<NonNullable<Espacio['calentarAlternativo']>>(async (_escena, _camara, vigente) => {
      expect(vigente()).toBe(true)
      if (!primera) {
        primera = vigente
        space.cancelarViaje()
      }
    })
    space.calentarAlternativo = calentar
    expect(await space.mostrar('juego', nivel)).toBeUndefined()
    expect(primera()).toBe(false)
    space.render(100)
    expect(dibujar).not.toHaveBeenCalled()
    expect(await space.mostrar('seleccion', nivel)).toBe(mesa)
    expect(calentar).toHaveBeenCalledTimes(2)
    expect(primera()).toBe(false)
    space.render(116)
    expect(dibujar).toHaveBeenCalledTimes(1)
    // Una selección ya preparada conserva la reutilización habitual.
    await space.mostrar('seleccion', nivel)
    expect(calentar).toHaveBeenCalledTimes(2)
  })

  it('preparar y retirar una mesa desconectada no redibuja la mesa visible', () => {
    const { space } = presentation()
    const invalidar = vi.spyOn(space, 'invalidar')
    const mesa = new Mesa(space, baseMesa('Otra mesa'))
    mesa.aplicarApariencia(true)
    expect(invalidar).not.toHaveBeenCalled()
    new THREE.Scene().add(mesa.grupo)
    mesa.aplicarApariencia(false)
    expect(invalidar).toHaveBeenCalledTimes(1)
    mesa.grupo.removeFromParent()
    mesa.dispose()
    expect(invalidar).toHaveBeenCalledTimes(1)
  })

  it('abre la precarga una sola vez al terminar la entrada', () => {
    const { space } = presentation(), lista = vi.fn()
    space.canvas.addEventListener('finportada', lista)
    space.render(100)
    expect(lista).not.toHaveBeenCalled()
    space.render(3100); space.render(4100)
    expect(lista).toHaveBeenCalledTimes(1)
  })

  it('cada pieza tiene una imagen horneada en los tres perfiles', () => {
    for (const perfil of ['actual','equilibrada','alta']) for (const activo of new Set(tipos.map(tipo => pieceAsset(tipo)))) {
      const file = readFileSync(new URL('../public/miniaturas/'+perfil+'/'+activo+'.webp', import.meta.url))
      expect(file.toString('ascii',0,4)).toBe('RIFF')
      expect(file.toString('ascii',8,12)).toBe('WEBP')
      expect(file.readUInt32LE(4)+8).toBe(file.length)
    }
  })
  it('no consume la animación de entrada durante una carga larga', () => {
    let now = 100
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { space, pose } = presentation(), initial = pose()
    space.pausarAnimaciones(true)
    now = 20000; space.render(now)
    expect(pose()).toEqual(initial)
    expect(space.renderer.render).not.toHaveBeenCalled()
    space.pausarAnimaciones(false); space.render(now)
    expect(pose()).toEqual(initial)
    space.render(now + 1200)
    expect(pose()).not.toEqual(initial)
  })
  it('reanuda una entrada empezada sin saltarse su tiempo al cambiar de modo', () => {
    let now = 100
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { space, pose } = presentation()
    space.render(now); now = 1300; space.render(now)
    const before = pose()
    space.pausarAnimaciones(true); now = 21300; space.render(now)
    space.pausarAnimaciones(false); space.render(now)
    expect(pose()).toEqual(before)
    space.render(now + 1000); expect(pose()).not.toEqual(before)
  })
  it('cuenta una sola pausa cuando la carga y una pérdida de contexto se superponen', () => {
    let now = 100
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { space, pose } = presentation()
    space.render(now); now = 1300; space.render(now)
    const before = pose()
    space.pausarAnimaciones(true)
    now = 2000; space.pausarAnimaciones(true, 'contexto')
    now = 5000; space.pausarAnimaciones(false); space.render(now)
    expect(pose()).toEqual(before)
    now = 8000; space.pausarAnimaciones(false, 'contexto'); space.render(now)
    expect(pose()).toEqual(before)
    space.render(now + 1000); expect(pose()).not.toEqual(before)
  })
})
