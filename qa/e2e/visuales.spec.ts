import { test, expect } from './entorno'
import type { CuadroVisual, ModuloVisual } from '../../src/render/contrato'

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

test('una pestaña oculta aplaza la comprobación sin borrar la preferencia de otra pestaña',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('tuki.v1.preferencias.visuales','"fotorealista"')
    localStorage.setItem('tuki.v1.preferencias.movimiento','"reducido"')
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true})
  })
  await page.goto('./?revision')
  await page.evaluate(()=>window.tukiQA.cargar('vuelta'))
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('tuki.v1.preferencias.visuales')!))).toBe('fotorealista')
  await page.evaluate(()=>{Reflect.deleteProperty(document,'hidden');document.dispatchEvent(new Event('visibilitychange'))})
  await expect(page.locator('#progreso-visuales')).toBeHidden()
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('tuki.v1.preferencias.visuales')!))).toBe('fotorealista')
  await expect(page.locator('.stage')).not.toHaveAttribute('data-preparando-calidad')
})

test('Default no descarga CALIDAD y WebGPU ausente conserva la partida',async({page})=>{
  const resources:string[]=[]
  page.on('request',r=>{if(r.url().includes('/fotorealista/'))resources.push(r.url())})
  await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined,configurable:true}))
  await page.goto('./?revision')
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
    localStorage.setItem('tuki.v1.preferencias.visuales','"fotorealista"')
    Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>{
      await new Promise(resolve=>setTimeout(resolve,1250))
      return null
    }},configurable:true})
  })
  await page.goto('./?revision')
  await expect(page.locator('#aviso')).toContainText('no reúne los requisitos')
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('tuki.v1.preferencias.visuales')!))).toBe('fotorealista')
  await expect(page.locator('.stage')).not.toHaveAttribute('data-preparando-calidad')
  expect(resources).toEqual([])
  await expect(page.locator('canvas[data-render=fotorealista]')).toHaveCount(0)
  await expect(page.locator('#carga')).toBeHidden()
})
