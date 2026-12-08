import { abrirRevision, test, expect } from './entorno'
import type { DirectionalLight, Mesh, Scene, Vector3 } from 'three'

// Windows CDP can omit the compatibility click after an injected touch drag,
// including headless Chromium. Keep the drawing gestures tactile; use mouse
// clicks for toolbar buttons after those gestures.
// This browser option has worker scope, so it must be set for the entire file.
test.use(process.platform === 'win32' ? { headless:true } : {})

test('una mesa pendiente mantiene sus controles deshabilitados hasta poder usar las piezas', async ({ page }) => {
  await page.addInitScript(() => window.tukiPrueba.sembrar({
    completados: ['recta', 'curva', 'libro', 'taza'], audio: false, movimiento: 'reducido',
  }))
  let liberar!: () => void
  const espera = new Promise<void>(resolve => { liberar = resolve })
  await page.route('**/models/ramp.glb', async route => { await espera; await route.continue() })
  try {
    await abrirRevision(page)
    await page.locator('[data-action=jugar-vuelta]').click()
    await expect(page.locator('[data-action=superior]')).toBeDisabled()
    await expect(page.locator('#bandeja')).toHaveJSProperty('inert', true)
  } finally { liberar() }
  await expect(page.getByRole('button', { name: 'Vista superior' })).toBeEnabled()
  await page.keyboard.press('t')
  await expect(page.getByRole('dialog', { name: 'Piezas disponibles' })).toBeVisible()
})

test('la llegada a la mesa 05 deja fuera de cuadro el origen y solo dibuja las dos mesas del viaje', async ({ page }, testInfo) => {
  await page.setViewportSize({ width:1913, height:946 })
  await page.addInitScript(() => {
    window.tukiPrueba.sembrar({
      completados:['recta','curva','libro','taza','vuelta','bajada','subibaja','salto','recepcion','puerta','disparo','puente','espera','saltos','contrapeso','mate'], audio:false, movimiento:'completo', apariencia:'claro'
    })
    // Inspect actual render frames using Three's devtools observer, including the frame before cleanup.
    const hook = new EventTarget()
    hook.addEventListener('observe', event => {
      const scene = (event as CustomEvent).detail as Scene
      if (!scene.isScene) return
      scene.onBeforeRender = (_renderer, _scene, camera) => {
        if (!document.querySelector('[data-level=vuelta][aria-pressed=true]')) return
        const tableros: Mesh[] = []
        scene.traverseVisible(objeto => {
          if (objeto.name === 'table' && (objeto as Mesh).isMesh) tableros.push(objeto as Mesh)
        })
        if (!tableros.length) return
        const sol = scene.children.find(o => o.type === 'DirectionalLight' && o.castShadow) as DirectionalLight
        const suelo = scene.children.find(o => o.userData.tukiAsset === 'floor')!
        const sombra = sol.shadow.camera
        const direccion = sol.position.clone().sub(sol.target.position)
        const enMapa = (p: Vector3) => {
          const { x, y, z } = p.clone().project(sombra)
          return Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 1
        }
        let sombraCompleta = true
        let origenEnCuadro = false
        for (const mesh of tableros) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
          const caja = mesh.geometry.boundingBox!
          for (const x of [caja.min.x, caja.max.x]) for (const z of [caja.min.z, caja.max.z]) {
            const tapa = mesh.position.clone().set(x, caja.max.y, z).applyMatrix4(mesh.matrixWorld)
            const huella = tapa.clone().addScaledVector(direccion, (suelo.position.y - tapa.y) / direccion.y)
            if (!enMapa(tapa) || !enMapa(huella)) sombraCompleta = false
          }
          const posicion = mesh.getWorldPosition(mesh.position.clone())
          if (Math.hypot(posicion.x, posicion.z) < .01) continue
          const vertices = mesh.geometry.getAttribute('position')
          for (let i = 0; i < vertices.count; i++) {
            const p = posicion.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld).project(camera)
            if (Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) <= 1) origenEnCuadro = true
          }
        }
        window.fotogramasMesas.push({ total: tableros.length, origenEnCuadro, sombraCompleta,
          mapa: [...sombra.projectionMatrix.elements, ...sombra.matrixWorld.elements].join(','),
          area: (sombra.right - sombra.left) * (sombra.top - sombra.bottom) })
      }
    })
    Object.assign(window, { __THREE_DEVTOOLS__: hook, fotogramasMesas: [] })
  })
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('vuelta'))
  await page.getByRole('button', {name:'Volver a desafíos'}).click()
  for (const [width, height, desde] of [[1913,946,'taza'], [390,844,'recta'], [844,390,'subibaja']] as const) {
    await page.setViewportSize({width, height})
    await page.locator('[data-level=' + desde + ']').click()
    // Entering play waits for the source models, then returning uses the same prepared board.
    await page.locator('[data-action=jugar-' + desde + ']').click()
    await expect(page.getByRole('button',{name:'Empujar'})).toBeEnabled()
    await page.getByRole('button',{name:'Volver a desafíos'}).click()
    await page.evaluate(() => { window.fotogramasMesas.length = 0 })
    await page.locator('[data-level=vuelta]').click()
    await page.waitForFunction(() => {
      const frames = window.fotogramasMesas
      return frames.some(f => f.total > 1) && frames.at(-1)?.total === 1
    })
    const frames = await page.evaluate(() => window.fotogramasMesas)
    expect(Math.max(...frames.map(f => f.total))).toBe(2)
    const viaje = frames.filter(f => f.total === 2)
    expect(viaje.at(-1)?.origenEnCuadro).toBe(false)
    expect(viaje.every(f => f.sombraCompleta)).toBe(true)
    expect(new Set(viaje.map(f => f.mapa)).size).toBe(1)
    expect(frames.at(-1)!.area).toBeLessThan(viaje[0].area)
    await page.screenshot({path: testInfo.outputPath('mesa-05-' + width + 'x' + height + '.png')})
  }
})

declare global {
  interface Window {
    fotogramasMesas: { total: number; origenEnCuadro: boolean; sombraCompleta: boolean; mapa: string; area: number }[]
    posesArmadoVisible: number[][]
  }
}

test('el selector muestra el armado guardado del desafío y su variante desde una sesión nueva', async ({ page }) => {
  await page.addInitScript(() => {
    window.tukiPrueba.sembrar({ completados: ['recta', 'curva', 'libro', 'taza-llave'], audio: false, movimiento: 'reducido' })
    const hook = new EventTarget()
    hook.addEventListener('observe', event => {
      const scene = (event as CustomEvent).detail as Scene
      if (!scene.isScene) return
      scene.onAfterRender = () => {
        if (!scene.userData.tukiFondo) return
        const poses: number[][] = []
        scene.traverseVisible(objeto => {
          if (objeto.userData.activo) poses.push([...objeto.position.toArray(), objeto.rotation.y])
        })
        window.posesArmadoVisible = poses
      }
    })
    Object.assign(window, { __THREE_DEVTOOLS__: hook })
  })
  await abrirRevision(page)
  async function guardarArmado(nombre: string) {
    await page.evaluate(nombre => window.tukiQA.cargar(nombre), nombre)
    await page.getByRole('button', { name: 'Más acciones' }).click()
    await page.getByRole('button', { name: 'Retirar todas' }).click()
    await expect.poll(() => page.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBe(0)
    await page.keyboard.press('Control+z')
    await expect.poll(() => page.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBeGreaterThan(0)
    await expect(page.locator('.save-status')).toBeHidden()
    return page.evaluate(() => window.tukiQA.estado().armado.piezas.map(p => [...p.posicion, p.giroY * (Math.PI / 180)]))
  }
  const base = await guardarArmado('taza-mixta')
  const variante = await guardarArmado('llave-abierta')
  const visibles = () => page.evaluate(() => window.posesArmadoVisible)
  await page.getByRole('button', { name: 'Volver a desafíos' }).click()
  await expect.poll(visibles).toEqual(variante)

  await page.reload()
  await page.getByRole('button', { name: 'Desafíos', exact: true }).click()
  await expect.poll(visibles).toEqual(base)
  await page.getByRole('button', { name: 'La llave de paso', exact: true }).click()
  await expect.poll(visibles).toEqual(variante)
  await page.locator('[data-level=recta]').click()
  await expect.poll(visibles).toEqual([])
  await page.locator('[data-level=taza]').click()
  await page.getByRole('button', { name: 'La llave de paso', exact: true }).click()
  await expect.poll(visibles).toEqual(variante)
})

test('el atril conserva el canvas, oculta los bloqueos y acepta cambios durante el viaje', async ({ page }) => {
  await abrirRevision(page)
  const canvas = await page.locator('#mesa').elementHandle()
  await page.getByRole('button', { name: 'Desafíos', exact: true }).click()
  const elegida = page.locator('.ficha[aria-pressed=true]')
  await expect(elegida).toHaveAttribute('data-level', 'recta')
  await page.locator('[data-level=curva]').click()
  await expect(page.getByRole('status').filter({ hasText: 'Completá La recta.' })).toBeVisible()
  await expect(elegida).toHaveAttribute('data-level','recta')
  await page.getByRole('button', { name: 'Volver al inicio' }).click()
  await expect(page.getByRole('button', { name: 'Jugar La recta' })).toBeVisible()
  expect(await page.evaluate(() => window.tukiPrueba.progreso())).toEqual([])
  expect(await canvas!.evaluate(c => c === document.querySelector('#mesa'))).toBe(true)

  await page.evaluate(() => window.tukiPrueba.sembrar({
    completados:['recta','curva','libro','taza','vuelta','bajada','subibaja','salto','recepcion','puerta','disparo','puente','espera','saltos','contrapeso','mate','a-los-saltos','ciudad-de-cajas','correo','puente-de-doble-uso'], audio:false, movimiento:'completo'
  }))
  await page.reload()
  await page.getByRole('button', {name:'Jugar',exact:true}).click()
  await expect(page.locator('.ficha')).toHaveCount(20)
  for (const id of ['curva','puente','taza']) await page.locator('[data-level='+id+']').click()
  await expect(elegida).toHaveAttribute('data-level','taza')
  await page.getByRole('button',{name:'La llave de paso',exact:true}).click()
  await expect(elegida).toHaveAttribute('data-level','taza')
  await expect(page.getByRole('heading', { name:'La llave de paso' })).toBeVisible()
  await page.getByRole('button', { name:'Alrededor de la taza', exact:true }).click()
  await expect(page.getByRole('button', { name:'Jugar Alrededor de la taza' })).toBeVisible()
  await page.locator('[data-level=vuelta]').click()
  await expect(page.getByRole('button', { name:'La llave de paso', exact:true })).toHaveCount(0)
  await page.locator('[data-level=taza]').click()
  await page.getByRole('button',{name:'La llave de paso',exact:true}).click()
  await page.getByRole('button',{name:'Jugar La llave de paso'}).click()
  await expect(page.getByRole('button',{name:'Empujar',exact:true})).toBeEnabled()
  expect((await page.evaluate(() => window.tukiQA.estado())).armado.nivel).toBe('taza-llave')
})

test.describe('gestos sobre el tablero', () => {
  test.use({ viewport: { width:390, height:844 }, hasTouch:true })
  test('la referencia táctil cabe en pantallas pequeñas y dos dedos cancelan la fila', async ({ page, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'La inyección multipuntero usa el transporte táctil CDP de Chromium.')
    await page.addInitScript(() => window.tukiPrueba.sembrar({ audio: false, movimiento: 'reducido' }))
    await abrirRevision(page)
    await page.getByRole('button', { name: 'Jugar La recta' }).tap()
    await expect(page.getByRole('button', { name: 'Empujar' })).toBeEnabled()
    const sesion = await page.context().newCDPSession(page)
    for (const [width, height] of [[320, 640], [844, 390]]) {
      await page.setViewportSize({ width, height })
      const trazar = page.getByRole('button', { name: 'Trazar fila', exact: true })
      await trazar.click()
      await expect(trazar).toHaveClass('active')
      const a = { ...await page.evaluate(() => window.tukiQA.proyectar([-.054, 0, 0])), id: 1 }
      await sesion.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] })
      await expect(page.locator('#inicio-trazo')).toBeInViewport({ ratio: 1 })
      await expect(page.locator('#indicador')).toBeInViewport({ ratio: 1 })
      await page.screenshot({ path: info.outputPath('inicio-tactil-' + width + '.png') })
      await sesion.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...a, x: a.x + 12 }] })
      await sesion.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a, { ...a, x: a.x + 35, id: 2 }] })
      await sesion.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect(page.locator('#inicio-trazo')).toBeHidden()
      expect(await page.evaluate(() => window.tukiQA.estado().previas)).toEqual([])
      expect(await page.evaluate(() => window.tukiQA.estado().armado.piezas)).toEqual([])
      await page.getByRole('button', { name: 'Seleccionar', exact: true }).click()
    }
  })
  test('dos dedos cancelan la edición y un trazo táctil completa La recta', async ({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'La inyección multipuntero usa el transporte táctil CDP de Chromium.')
    await abrirRevision(page)
    await page.getByRole('button',{name:'Jugar La recta'}).tap()
    await expect(page.getByRole('button',{name:'Empujar'})).toBeEnabled()
    const sesion = await page.context().newCDPSession(page)
    const tocar = (type: 'touchStart'|'touchMove'|'touchEnd', touchPoints: {x:number;y:number;id:number}[]) =>
      sesion.send('Input.dispatchTouchEvent', {type, touchPoints})
    const proyectar = (x:number) => page.evaluate(x => window.tukiQA.proyectar([x,0,0]),x)
    const a = {...await proyectar(0), id:1}
    await page.locator('[data-tool=domino]').tap()
    await tocar('touchStart',[a])
    await tocar('touchStart',[a, {x:a.x+30,y:a.y+20,id:2}])
    await tocar('touchMove',[a, {x:a.x+65,y:a.y+35,id:2}])
    await tocar('touchEnd',[])
    const estado = await page.evaluate(() => window.tukiQA.estado())
    expect(estado.armado.piezas).toHaveLength(0)
    expect(estado.armado.saldo.domino).toBe(6)
    await page.getByRole('button',{name:'Vista superior'}).click()
    const trazar = page.getByRole('button',{name:'Trazar fila',exact:true})
    await trazar.click()
    await expect(trazar).toHaveClass('active')
    const desde = {...await proyectar(-.054),id:1}, hasta = {...await proyectar(.055),id:1}
    await tocar('touchStart',[desde])
    await expect(page.locator('#inicio-trazo')).toBeVisible()
    await expect(page.locator('#inicio-trazo')).toHaveClass(/tactil/)
    expect((await page.locator('#inicio-trazo').boundingBox())!.width).toBeGreaterThanOrEqual(64)
    expect((await page.evaluate(() => window.tukiQA.estado())).armado.piezas).toHaveLength(0)
    for (let i = 1; i <= 12; i++) {
      await tocar('touchMove',[{x:desde.x+(hasta.x-desde.x)*i/12, y:desde.y+(hasta.y-desde.y)*i/12, id:1}])
    }
    await tocar('touchEnd',[])
    await expect.poll(() => page.evaluate(() => window.tukiQA.estado().validando)).toBe(false)
    const fila = await page.evaluate(() => window.tukiQA.estado())
    expect(fila.armado.piezas).toHaveLength(5)
    expect(fila.armado.saldo.domino).toBe(1)
    expect(fila.herramienta).toBeNull()
    await expect(page.locator('#inicio-trazo')).toBeHidden()
    await page.getByRole('button',{name:'Empujar'}).click()
    await expect.poll(async () => (await page.evaluate(() => window.tukiQA.estado())).fase).not.toBe('edicion')
    await expect(page.getByRole('heading',{name:'Completaste La recta'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Siguiente'})).toBeInViewport({ratio:1})
  })
})
