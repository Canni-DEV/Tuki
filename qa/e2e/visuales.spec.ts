import { abrirRevision, test, expect } from './entorno'
import type { CuadroVisual, ModuloVisual } from '../../src/render/contrato'
import type { OrthographicCamera, Scene, SpotLight, WebGLRenderer } from 'three'

test('Default ilumina las tapas del desafío 06 y conserva la sombra entre los libros', async ({ page }) => {
  await page.setViewportSize({width: 960, height: 540})
  await page.addInitScript(() => {
    window.tukiPrueba.sembrar({completados: ['recta','curva','libro','taza','vuelta'], apariencia: 'oscuro', audio: false, movimiento: 'reducido'})
    const hook = new EventTarget()
    hook.addEventListener('observe', event => {
      const scene = (event as CustomEvent).detail as Scene
      if (!scene.isScene) return
      scene.onAfterRender = (renderer, _, camera) => {
        if (renderer.getRenderTarget() || !scene.children.some(o => o.type === 'SpotLight')) return
        Object.assign(window, { escenaSombras: { scene, renderer, camera } })
      }
    })
    Object.assign(window, { __THREE_DEVTOOLS__: hook })
  })
  await abrirRevision(page)
  await page.getByRole('button', {name: 'Desafíos', exact: true}).click()
  await page.locator('[data-level=bajada]').click()
  await page.locator('[data-action=jugar-bajada]').click()
  await expect(page.getByRole('button', {name:'Empujar'})).toBeEnabled()
  const diferencias = await page.evaluate(() => {
    const { scene, renderer, camera: original } = (window as unknown as {
      escenaSombras: { scene: Scene; renderer: WebGLRenderer; camera: OrthographicCamera }
    }).escenaSombras
    const foco = scene.children.find(o => o.type === 'SpotLight') as SpotLight
    const camera = original.clone()
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
    const az = 41.76 * Math.PI/180, el = 26.2 * Math.PI/180
    const centro = camera.position.clone().set(.12, .075, .03)
    camera.position.set(Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)).multiplyScalar(1.35).add(centro)
    camera.lookAt(centro)
    Object.assign(camera, { left: -.23*w/h, right: .23*w/h, top: .23, bottom: -.23 })
    camera.updateProjectionMatrix()
    function capturar() {
      renderer.render(scene, camera)
      const pixels = new Uint8Array(w*h*4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      return pixels
    }
    const actual = capturar()
    const intensidad = foco.shadow.intensity
    foco.shadow.intensity = 0
    const sinSombras = capturar()
    foco.shadow.intensity = intensidad
    function medir(x: number, y: number, z: number) {
      const valores: number[] = []
      for (let i=0; i<15; i++) for (let j=0; j<5; j++) {
        const p = centro.clone().set(x+i*.0006, y, z+j*.0006).project(camera)
        const pixel = 4*(Math.floor((p.y+1)*h/2)*w + Math.floor((p.x+1)*w/2))
        valores.push(sinSombras[pixel+1] - actual[pixel+1])
      }
      return valores.sort((a,b)=>a-b)
    }
    return { iluminada: medir(-.169, .130, -.017), bajoLibro: medir(-.094, .099, -.02) }
  })
  // The flat red cover is fully lit; the overhanging book still shades the atlas.
  expect(diferencias.iluminada.at(-1)).toBeLessThanOrEqual(2)
  expect(diferencias.bajoLibro[0]).toBeGreaterThan(12)
})

test('Calidad con GPU real conserva la salida si la precarga termina en el mismo cuadro', async ({ page, browserName }) => {
  test.skip(process.env.TUKI_PERF !== '1' || browserName !== 'chromium', 'Requiere WebGPU de escritorio.')
  await page.route('**/prueba-de-viaje', route => route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }))
  await page.goto('./prueba-de-viaje')
  // The GPU queue runs normally. Hold Three's animation clock so both draws always
  // land in one frame, even when the test machine takes longer than a refresh.
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T12:00:01Z'))
  const pixels = await page.evaluate(async () => {
    const base = new URL('./fotorealista/', location.href)
    const { create }: ModuloVisual = await import(new URL('runtime/index.js', base).href)
    const canvas = document.querySelector('canvas')!
    const session = await create({ canvas, backend: 'webgpu', quality: 'alta', effect: 'contacto',
      resourceURL: new URL('recursos/', base).href, onFailure: reason => { throw Error(reason) } })
    const frame = (color: number): CuadroVisual => ({
      width: 64, height: 64, dpr: 1, dark: true, objects: [], lights: [],
      camera: { type: 'orthographic', near: .01, far: 10, zoom: 1, left: -1, right: 1, top: 1, bottom: -1,
        matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,1,1], projection: [] },
      fondo: { superior: color, inferior: color, sombra: 0 },
    })
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    try {
      const samples = []
      for (const [destino, salida] of [[0x00ff00, 0xff0000], [0xff0000, 0x00ff00]]) {
        await session.calentarDestino(frame(destino))
        session.update(frame(salida))
        session.render()
        probe.drawImage(canvas, 32, 32, 1, 1, 0, 0, 1, 1)
        samples.push(Array.from(probe.getImageData(0, 0, 1, 1).data))
      }
      return samples
    } finally { session.dispose() }
  })
  expect(pixels).toEqual([[255, 0, 0, 255], [0, 255, 0, 255]])
})

test('Calidad con GPU real deja de enviar grupos al cancelar y permite reintentar la misma mesa', async ({ page, browserName }) => {
  test.skip(process.env.TUKI_PERF !== '1' || browserName !== 'chromium', 'Requiere WebGPU de escritorio.')
  await page.route('**/prueba-de-precarga', route => route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }))
  await page.goto('./prueba-de-precarga')
  const controles = await page.evaluate(async () => {
    const base = new URL('./fotorealista/', location.href)
    const { create }: ModuloVisual = await import(new URL('runtime/index.js', base).href)
    const session = await create({ canvas: document.querySelector('canvas')!, backend: 'webgpu', quality: 'alta',
      resourceURL: new URL('recursos/', base).href, onFailure: reason => { throw Error(reason) } })
    try {
      // Los sprites no se agrupan por instancias. Esta mesa necesita varios cuadros de preparación.
      const frame: CuadroVisual = {
        width: 64, height: 64, dpr: 1, dark: false, lights: [],
        camera: { type: 'orthographic', near: .01, far: 10, zoom: 1, left: -1, right: 1, top: 1, bottom: -1,
          matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,1,1], projection: [] },
        objects: Array.from({ length: 24 }, (_, i) => ({
          id: String(i), type: 'Sprite', name: 'sello', piece: '', asset: '', renderOrder: 0,
          castShadow: false, receiveShadow: false, matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
          materials: [{ id: 'sello', type: 'SpriteMaterial', name: '', color: [1,1,1], emissive: [0,0,0],
            roughness: 1, metalness: 0, opacity: 1, transparent: true, depthWrite: false, depthTest: true,
            side: 0, blending: 1, toneMapped: false, vertexColors: false }],
        })),
      }
      let cancelada = 0, reintento = 0, reutilizada = 0
      await session.calentarDestino(frame, () => { cancelada++; return false })
      await session.calentarDestino(frame, () => { reintento++; return true })
      await session.calentarDestino(frame, () => { reutilizada++; return true })
      return { cancelada, reintento, reutilizada }
    } finally { session.dispose() }
  })
  expect(controles.cancelada).toBe(1)
  expect(controles.reintento).toBeGreaterThan(controles.cancelada)
  expect(controles.reutilizada).toBe(0)
})

test('una pestaña oculta aplaza la comprobación sin borrar la preferencia de otra pestaña',async({page})=>{
  await page.addInitScript(()=>{
    void window.tukiPrueba.sembrar({ visuales: 'fotorealista', movimiento: 'reducido', parcial: true })
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true})
  })
  await abrirRevision(page)
  await page.evaluate(()=>window.tukiQA.cargar('vuelta'))
  expect(await page.evaluate(async()=>JSON.parse((await window.tukiRevision.almacen.leer<string>('perfil','tuki.v1.preferencias.visuales'))!))).toBe('fotorealista')
  await page.evaluate(()=>{Reflect.deleteProperty(document,'hidden');document.dispatchEvent(new Event('visibilitychange'))})
  await expect(page.locator('#progreso-visuales')).toBeHidden()
  expect(await page.evaluate(async()=>JSON.parse((await window.tukiRevision.almacen.leer<string>('perfil','tuki.v1.preferencias.visuales'))!))).toBe('fotorealista')
  await expect(page.locator('.stage')).not.toHaveAttribute('data-preparando-calidad')
})

test('Default no descarga CALIDAD y WebGPU ausente conserva la partida',async({page})=>{
  const resources:string[]=[]
  page.on('request',r=>{if(r.url().includes('/fotorealista/'))resources.push(r.url())})
  await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true}))
  await abrirRevision(page)
  await page.evaluate(()=>window.tukiQA.cargar('vuelta'))
  const before=await page.evaluate(()=>window.tukiQA.estado())
  await page.getByRole('button',{name:'Preferencias',exact:true}).click()
  await expect(page.getByLabel('Visuales',{exact:true})).toHaveValue('actual')
  await expect(page.getByRole('option',{name:'Default',exact:true})).toHaveCount(1)
  await expect(page.getByRole('option',{name:'Calidad',exact:true})).toHaveCount(1)
  await page.getByLabel('Visuales',{exact:true}).selectOption('fotorealista')
  await expect(page.locator('#pref-visuales-estado')).toContainText('no tiene WebGPU')
  await expect(page.getByLabel('Visuales',{exact:true})).toHaveValue('actual')
  await page.getByRole('button',{name:'Cerrar',exact:true}).click()
  const after=await page.evaluate(()=>window.tukiQA.estado())
  for(const key of ['armado','seleccion','vista','fase'] as const)expect(after[key]).toEqual(before[key])
  expect(resources).toEqual([])
  await page.getByRole('button',{name:'Empujar',exact:true}).click()
  await page.evaluate(()=>(window.tukiQA as unknown as {avanzarHastaResultado():Promise<void>}).avanzarHastaResultado())
  expect((await page.evaluate(()=>window.tukiQA.estado())).resultado).toBe('victoria')
})

test('CALIDAD guardada usa Default sin adaptador y conserva la preferencia para reintentar',async({page})=>{
  const resources:string[]=[]
  page.on('request',r=>{if(r.url().includes('/fotorealista/'))resources.push(r.url())})
  await page.addInitScript(()=>{
    void window.tukiPrueba.sembrar({ visuales: 'fotorealista', parcial: true })
    Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>{
      await new Promise(resolve=>setTimeout(resolve,1250))
      return null
    }},configurable:true})
  })
  await abrirRevision(page)
  await expect(page.locator('#aviso')).toContainText('no reúne los requisitos')
  expect(await page.evaluate(async()=>JSON.parse((await window.tukiRevision.almacen.leer<string>('perfil','tuki.v1.preferencias.visuales'))!))).toBe('fotorealista')
  await expect(page.locator('.stage')).not.toHaveAttribute('data-preparando-calidad')
  expect(resources).toEqual([])
  await expect(page.locator('canvas[data-render=fotorealista]')).toHaveCount(0)
  await expect(page.locator('#carga')).toBeHidden()
})
