import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { instance, loadModel } from '../src/modelos'
import { tipos, pieceAsset } from '../src/types'
import { PresentacionRender } from '../src/render/presentacion'
import type { Calidad, ModuloVisual, SesionVisual } from '../src/render/contrato'

export async function generar(perfil: 'actual' | Calidad) {
  const canvas = document.querySelector('canvas')!
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight(0xfff5df, 0xc1ad8b, 1.5))
  const light = new THREE.DirectionalLight(0xffebce, 2.5)
  light.position.set(-.4, .5, .7); scene.add(light)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .001, 2)
  const presentacion = new PresentacionRender()
  let renderer: THREE.WebGLRenderer | undefined, sesion: SesionVisual | undefined
  if (perfil === 'actual') {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    renderer.setSize(120, 120)
    renderer.setClearColor(0, 0)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.09
    const studio = new RoomEnvironment(), generator = new THREE.PMREMGenerator(renderer)
    scene.environment = generator.fromScene(studio, .04).texture
    scene.environmentIntensity = .47
    studio.dispose(); generator.dispose()
  } else {
    const ruta = new URL('/fotorealista/runtime/index.js', location.origin).href
    const modulo: ModuloVisual = await import(/* @vite-ignore */ ruta)
    sesion = await modulo.create({ canvas, backend: 'webgpu', quality: perfil, resourceURL: '/fotorealista/recursos/',
      onFailure: mensaje => { throw new Error(mensaje) } })
  }
  const imagenes: Record<string, string> = {}
  const copia = document.createElement('canvas')
  copia.width = copia.height = 120
  const ctx = copia.getContext('2d')!
  try {
    for (const activo of new Set(tipos.map(tipo => pieceAsset(tipo)))) {
      const root = instance(await loadModel(activo), 'thumbnail')
      scene.add(root)
      const bounds = new THREE.Box3().setFromObject(root)
      const center = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3())
      const half = Math.max(size.x, size.y, size.z) * .62
      Object.assign(camera, { left: -half, right: half, top: half, bottom: -half })
      camera.position.copy(center).add(new THREE.Vector3(.24, .17, .38))
      camera.lookAt(center); camera.updateProjectionMatrix()
      ctx.clearRect(0, 0, 120, 120)
      if (sesion) {
        const image = new Image()
        image.src = await sesion.thumbnail(presentacion.capture(scene, camera, 120, 120, false))
        await image.decode()
        ctx.drawImage(image, 0, 0)
      } else {
        renderer!.render(scene, camera)
        ctx.drawImage(canvas, 0, 0)
      }
      const pixels = ctx.getImageData(0, 0, 120, 120).data
      if (!pixels.some((v, i) => i % 4 === 3 && v > 0)) throw new Error('Miniatura vacía: ' + activo)
      imagenes[activo] = copia.toDataURL('image/webp', .95)
      scene.remove(root)
    }
  } finally { renderer?.dispose(); sesion?.dispose() }
  return imagenes
}
