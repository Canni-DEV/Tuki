import { abrirRevision, expect, type Page } from './entorno'
import { test } from './reloj-partida'

const boton = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function ganar(page: Page) {
  // Accelerated attempts can finish before a second pointer activation is accepted.
  await boton(page, 'Empujar').press('Enter')
  await page.evaluate(() => (window.tukiQA as unknown as { avanzarHastaResultado(): Promise<void> }).avanzarHastaResultado())
  await expect(page.getByRole('heading', { name: 'Completaste La recta' })).toBeVisible()
}

test('migra el perfil actual una vez y conserva únicamente las preferencias de arranque en localStorage', async ({page}) => {
  await page.addInitScript(() => {
    if (location.protocol !== 'http:' || sessionStorage.getItem('perfil-anterior')) return
    sessionStorage.setItem('perfil-anterior','1')
    localStorage.setItem('tuki.v1.campana.recta','true')
    localStorage.setItem('tuki.v1.preferencias.volumen.mesa','37')
    localStorage.setItem('tuki.v1.preferencias.apariencia','"oscuro"')
    localStorage.setItem('tuki.v1.preferencias.movimiento','"reducido"')
    localStorage.setItem('tuki.render.comprobacion',JSON.stringify({version:2,checkedAt:1000,profiles:{
      alta:{accepted:false,error:'Sin adaptador'},equilibrada:{accepted:false,error:'Sin adaptador'},
    }}))
  })
  await abrirRevision(page)
  await expect(boton(page,'Jugar La curva')).toBeVisible()
  const perfil = await page.evaluate(async () => {
    const db = window.tukiRevision.almacen
    return { claves: Object.keys(localStorage).sort(), volumen: await db.leer('perfil','tuki.v1.preferencias.volumen.mesa'),
      informe: await db.leer<string>('perfil','tuki.render.comprobacion'), tema: document.documentElement.dataset.apariencia,
      movimiento: document.documentElement.dataset.reducido }
  })
  expect(perfil).toMatchObject({ claves:['tuki.v1.preferencias.apariencia','tuki.v1.preferencias.movimiento'], volumen:'37', tema:'oscuro',movimiento:'true' })
  expect(JSON.parse(perfil.informe!)).toMatchObject({version:2,checkedAt:1000})
  await page.reload()
  const acceso = boton(page,'Historial de soluciones')
  await acceso.click()
  await expect(page.getByRole('dialog',{name:'Historial de soluciones'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(acceso).toBeFocused()
  await boton(page,'Desafíos').click()
  await expect(page.locator('.eleccion [data-action=historial]')).toHaveCount(0)
  await acceso.click()
  await expect(page.getByText('Todavía no hay soluciones guardadas.')).toBeVisible()
})

test('revisar y volver a probar A conserva la edición B y el progreso después de recargar', async ({page}) => {
  await page.addInitScript(() => window.tukiPrueba.sembrar({audio:false,movimiento:'reducido'}))
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  await ganar(page)
  await boton(page,'Editar armado').press('Enter')
  await ganar(page)
  await boton(page,'Editar armado').press('Enter')
  await boton(page,'Más acciones').click()
  await boton(page,'Retirar todas').click()
  await expect.poll(() => page.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBe(0)
  const antes = await page.evaluate(() => window.tukiQA.estado())
  await boton(page,'Más acciones').click()
  await boton(page,'Mis soluciones').click()
  const historial = page.getByRole('dialog',{name:'Mis soluciones'})
  await expect(historial.locator('article')).toHaveCount(1)
  await expect(historial.locator('header')).toContainText('La recta')
  await expect(historial.locator('article')).not.toContainText('La recta')
  await historial.getByRole('button',{name:'Más opciones de Solución 1'}).click()
  await historial.getByRole('button',{name:'Renombrar'}).click()
  await historial.getByLabel('Nombre de la solución').fill('Mi primera recta')
  await historial.getByRole('button',{name:'Guardar'}).click()
  await historial.getByRole('button',{name:'Revisar'}).click()
  const visor = page.frameLocator('iframe[title="Mi primera recta"]')
  await visor.getByRole('button',{name:'Empujar'}).click()
  await expect(visor.getByRole('button',{name:'Repetir'})).toBeVisible({timeout:45000})
  await expect(visor.getByRole('heading',{name:'Meta alcanzada'})).toBeVisible()
  await boton(page,'Volver').click()
  await expect(historial.getByRole('button',{name:'Revisar'})).toBeFocused()
  await historial.getByRole('button',{name:'Cerrar'}).click()
  await boton(page,'Cerrar').click()
  expect(await page.evaluate(() => window.tukiQA.estado())).toMatchObject({
    armado: antes.armado, seleccion: antes.seleccion, historia: antes.historia, futuro: antes.futuro,
  })
  await page.keyboard.press('Control+z')
  await expect.poll(() => page.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBeGreaterThan(0)
  const reanudable = await page.evaluate(() => window.tukiQA.estado().armado)
  await expect(page.locator('.save-status')).toBeHidden()
  await page.reload()
  await boton(page,'Desafíos').click()
  await page.locator('[data-level=recta]').click()
  await boton(page,'Jugar La recta').click()
  await expect(boton(page,'Empujar')).toBeEnabled()
  expect(await page.evaluate(() => window.tukiQA.estado().armado)).toEqual(reanudable)
  await boton(page,'Más acciones').click(); await boton(page,'Mis soluciones').click()
  await historial.getByRole('button',{name:'Más opciones de Mi primera recta'}).click()
  await historial.getByRole('button',{name:'Borrar',exact:true}).click()
  await historial.getByRole('button',{name:'Confirmar borrado'}).click()
  await expect(historial.locator('article')).toHaveCount(0)
  expect(await page.evaluate(() => window.tukiPrueba.progreso())).toContain('recta')
})

test('el visor cambia entre 1× y ¼× desde el mismo paso y conserva la velocidad al repetir', async ({ page, pausarPartida }) => {
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  await ganar(page)
  await boton(page, 'Historial de soluciones').click()
  const ficha = page.getByRole('dialog', { name: 'Historial de soluciones' }).locator('article')
  await expect(ficha).toHaveCount(1)
  // Open the saved solution with the QA clock probe to measure actual physics steps.
  const id = (await ficha.getAttribute('data-id'))!
  await page.goto('./?revision&miSolucion=' + encodeURIComponent(id))
  const empujar = boton(page, 'Empujar')
  const normal = boton(page, 'Normal 1×'), lenta = boton(page, 'Lenta ¼×')
  await expect(empujar).toBeEnabled()
  await expect(normal).toHaveAttribute('aria-pressed', 'true')
  await pausarPartida()
  const paso = () => page.evaluate(() => window.tukiQA.estado().paso)
  async function pasosEn320ms() {
    const inicio = await paso()
    await page.clock.runFor(320)
    return (await paso()) - inicio
  }
  await lenta.press('Space')
  await expect(lenta).toBeFocused()
  await empujar.press('Enter')
  const pasosLentos = await pasosEn320ms()
  expect(pasosLentos).toBeGreaterThanOrEqual(9)
  expect(pasosLentos).toBeLessThanOrEqual(10)
  await normal.press('Enter')
  expect(await paso()).toBe(pasosLentos)
  const pasosNormales = await pasosEn320ms()
  expect(pasosNormales).toBeGreaterThanOrEqual(38)
  expect(pasosNormales).toBeLessThanOrEqual(39)
  await lenta.press('Enter')
  expect(await paso()).toBe(pasosLentos + pasosNormales)
  await page.clock.resume()
  await expect(page.getByRole('heading', { name: 'Meta alcanzada' })).toBeVisible({ timeout: 45000 })
  await page.clock.pauseAt(new Date('2026-01-01T02:00:00Z'))
  await boton(page, 'Repetir').press('Enter')
  await expect(lenta).toHaveAttribute('aria-pressed', 'true')
  expect(await pasosEn320ms()).toBe(pasosLentos)
  await boton(page, 'Detener').press('Enter')
  await empujar.press('Enter')
  expect(await pasosEn320ms()).toBe(pasosLentos)
})

test('el historial pausa una cadena durante la revisión y retoma desde el mismo paso', async ({ page, pausarPartida }) => {
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  await ganar(page)
  await expect(page.locator('.save-status')).toBeHidden()
  await pausarPartida()
  await boton(page, 'Repetir').press('Enter')
  await page.clock.runFor(80)
  const estado = () => page.evaluate(() => {
    const { fase, paso, eventos, armado } = window.tukiQA.estado()
    return { fase, paso, eventos, armado }
  })
  const antes = await estado()
  expect(antes.fase).toBe('prueba')
  expect(antes.paso).toBeGreaterThan(0)
  const acceso = boton(page, 'Historial de soluciones')
  await acceso.press('Enter')
  const historial = page.getByRole('dialog', { name: 'Historial de soluciones' })
  await expect(historial.locator('article')).toContainText('Campaña · La recta')
  await page.clock.fastForward(60000)
  expect(await estado()).toEqual(antes)
  await historial.getByRole('button', { name: 'Revisar' }).press('Enter')
  const visor = page.frameLocator('iframe')
  const empujarEnVisor = visor.getByRole('button', { name: 'Empujar' })
  // Resume after the iframe has installed its clock, including in Firefox.
  await expect(empujarEnVisor).toBeEnabled()
  await page.clock.resume()
  await empujarEnVisor.click()
  await expect(visor.getByRole('heading', { name: 'Meta alcanzada' })).toBeVisible({ timeout: 45000 })
  expect(await estado()).toEqual(antes)
  await visor.getByRole('button', { name: 'Repetir' }).press('Escape')
  await expect(historial.getByRole('button', { name: 'Revisar' })).toBeFocused()
  await page.clock.pauseAt(new Date('2026-01-01T03:00:00Z'))
  expect(await estado()).toEqual(antes)
  await historial.getByRole('button', { name: 'Cerrar' }).press('Enter')
  await expect(acceso).toBeFocused()
  expect(await estado()).toEqual(antes)
  await page.clock.runFor(64)
  const despues = await estado()
  expect(despues.fase).toBe('prueba')
  expect(despues.paso).toBeGreaterThan(antes.paso)
  expect(despues.paso - antes.paso).toBeLessThanOrEqual(8)
  await page.clock.runFor(4000)
  await expect(page.getByRole('heading', { name: 'Completaste La recta' })).toBeVisible()
  expect(await page.evaluate(() => window.tukiPrueba.progreso())).toEqual(['recta'])
})

test('conserva dos soluciones físicas distintas de La recta después de recargar', async ({ page }, info) => {
  await abrirRevision(page)
  for (const nombre of ['recta', 'recta-alternativo']) {
    await page.evaluate(n => window.tukiQA.cargar(n), nombre)
    await ganar(page)
    await expect(page.locator('.save-status')).toBeHidden()
  }
  await page.reload()
  await boton(page, 'Desafíos').click()
  await page.locator('[data-level=recta]').click()
  await boton(page, 'Mis soluciones').click()
  const entradas = page.getByRole('dialog', { name: 'Mis soluciones' }).locator('article')
  await expect(entradas).toHaveCount(2)
  await expect(entradas.first().getByRole('heading')).toHaveText('Solución 2')
  await expect(entradas.last().getByRole('heading')).toHaveText('Solución 1')
  await page.getByRole('dialog', { name: 'Mis soluciones' }).screenshot({ path: info.outputPath('historial-escritorio.png') })
  await page.setViewportSize({ width: 320, height: 310 })
  const historial = page.getByRole('dialog', { name: 'Mis soluciones' })
  const cierre = historial.getByRole('button', { name: 'Cerrar' })
  const antes = await cierre.boundingBox()
  await historial.screenshot({ path: info.outputPath('historial-movil.png') })
  const desplazamiento = await historial.locator('.soluciones-lista').evaluate(el => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  expect(desplazamiento).toBeGreaterThan(0)
  expect(await cierre.boundingBox()).toEqual(antes)
  await expect(cierre).toBeInViewport()
})

test('una escritura abortada conserva la victoria en sesión y reintenta la solución con el progreso en una sola transacción', async ({ page }) => {
  await abrirRevision(page)
  await page.evaluate(() => {
    const agregar = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      const req = agregar.apply(this, args)
      if (this.name === 'soluciones') {
        IDBObjectStore.prototype.add = agregar
        this.transaction.abort()
      }
      return req
    }
    return window.tukiQA.cargar('recta')
  })
  await ganar(page)
  await expect(page.locator('.save-status')).toContainText('No se pudo guardar')
  const estado = () => page.evaluate(() => window.tukiRevision.almacen.transaccion(['perfil','soluciones'], 'readonly', tx => {
    const victorias = tx.objectStore('perfil').get('tuki.v1.campana.recta')
    const soluciones = tx.objectStore('soluciones').count()
    return () => [victorias.result ?? null, soluciones.result]
  }))
  expect(await estado()).toEqual([null,0])
  await boton(page,'Reintentar').click()
  await expect.poll(estado).toEqual(['true',1])
})

test('un guardado de preferencias pendiente respeta la elección del intento recuperado', async ({ page }) => {
  await page.addInitScript(() => window.tukiPrueba.sembrar({ audio: false, movimiento: 'reducido' }))
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  const armado = await page.evaluate(() => window.tukiQA.estado().armado)
  await boton(page, 'Más acciones').click()
  await boton(page, 'Retirar todas').click()
  await expect.poll(() => page.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBe(0)
  await expect(page.locator('.save-status')).toBeHidden()
  await boton(page, 'Volver a desafíos').click()
  await page.evaluate(async armado => {
    await window.tukiRevision.almacen.transaccion(['borradores'], 'readwrite', tx => {
      tx.objectStore('borradores').put({ id: 'recuperado', nivel: 'recta', revisionGuardado: 1, fecha: Date.now(), armado })
      return () => undefined
    })
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const req = put.apply(this, args)
      if (this.name === 'perfil') {
        IDBObjectStore.prototype.put = put
        this.transaction.abort()
      }
      return req
    }
  }, armado)
  await boton(page, 'Activar sonido').click()
  await expect(page.locator('.save-status')).toContainText('No se pudo guardar')
  await boton(page, 'Jugar La recta').click()
  await page.getByRole('button', { name: /Intento recuperado/ }).click()
  await expect(boton(page, 'Empujar')).toBeVisible()
  expect(await page.evaluate(() => window.tukiQA.estado().armado)).toEqual(armado)

  await boton(page, 'Más acciones').click()
  await boton(page, 'Retirar todas').click()
  await expect.poll(() => page.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBe(0)
  await boton(page, 'Reintentar').click()
  await expect(page.locator('.save-status')).toBeHidden()
  const borradores = await page.evaluate(() => window.tukiRevision.almacen.transaccion(['borradores'], 'readonly', tx => {
    const req = tx.objectStore('borradores').getAll()
    return () => req.result
  }))
  expect(borradores).toHaveLength(2)
  expect(borradores.find(b => b.id === 'recuperado')).toMatchObject({ revisionGuardado: 2, armado: { piezas: [] } })
  expect(borradores.find(b => b.id !== 'recuperado')).toMatchObject({ revisionGuardado: 1, armado: { piezas: [] } })
})

test('dos pestañas que editan el mismo nivel conservan ambos borradores al volver', async ({ page, context }) => {
  await abrirRevision(page)
  const otra = await context.newPage()
  try {
    await abrirRevision(otra)
    for (const p of [page,otra]) {
      await p.bringToFront()
      await p.evaluate(() => window.tukiQA.cargar('recta'))
    }
    for (const p of [page,otra]) {
      await p.bringToFront()
      await boton(p,'Más acciones').click()
      await boton(p,'Retirar todas').click()
      await expect.poll(() => p.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBe(0)
      if (p === otra) {
        await p.keyboard.press('Control+z')
        await expect.poll(() => p.evaluate(() => window.tukiQA.estado().armado.piezas.length)).toBeGreaterThan(0)
      }
      await expect(p.locator('.save-status')).toBeHidden()
    }
    await page.bringToFront()
    await page.reload()
    await boton(page,'Jugar La recta').click()
    await expect(page.getByRole('heading',{name:'Continuar intento'})).toBeVisible()
    await page.getByRole('button',{name:/Intento recuperado/}).click()
    await expect(boton(page,'Empujar')).toBeEnabled()
    expect((await page.evaluate(() => window.tukiQA.estado().armado)).piezas.length).toBeGreaterThan(0)
  } finally { await otra.close() }
})

test('actualizar una biblioteca v1 conserva sus cuatro colecciones y reanuda una migración interrumpida', async ({ page }) => {
  await page.route('**/preparar-perfil', route => route.fulfill({contentType:'text/html',body:'<html></html>'}))
  await page.goto('./preparar-perfil')
  await page.evaluate(async () => {
    localStorage.setItem('tuki.v1.campana.recta','true')
    const req = indexedDB.open('tuki.v1',1)
    req.onupgradeneeded = () => {
      for (const nombre of ['documentos','indice','intentos']) {
        const tabla = req.result.createObjectStore(nombre,{keyPath:'id'})
        tabla.add({id:'anterior',revisionGuardado:2})
      }
      req.result.createObjectStore('victorias').put(true,'desafio-v1')
    }
    await new Promise<void>((resolve,reject) => { req.onsuccess = () => { req.result.close(); resolve() }; req.onerror = () => reject(req.error) })
  })
  await page.addInitScript(() => {
    if (sessionStorage.getItem('permitir-migracion')) return
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const req = put.apply(this,args)
      if (this.name === 'perfil' && args[1] === 'migracion-local-v1') this.transaction.abort()
      return req
    }
  })
  await abrirRevision(page)
  await expect(page.locator('.save-status')).toContainText('No se pudo guardar')
  expect(await page.evaluate(() => localStorage.getItem('tuki.v1.campana.recta'))).toBe('true')
  expect(await page.evaluate(() => window.tukiRevision.almacen.leer('perfil','tuki.v1.campana.recta'))).toBeUndefined()
  await page.evaluate(() => sessionStorage.setItem('permitir-migracion','1'))
  page.once('dialog',d => d.accept())
  await page.reload()
  await expect(boton(page,'Jugar La curva')).toBeVisible()
  const conservados = await page.evaluate(async () => {
    const db = window.tukiRevision.almacen
    return Promise.all([db.leer('documentos','anterior'), db.listar(), db.leer('intentos','anterior'), db.victorias()])
  })
  expect(conservados).toEqual([{id:'anterior',revisionGuardado:2},[{id:'anterior',revisionGuardado:2}],{id:'anterior',revisionGuardado:2},['desafio-v1']])
  expect(await page.evaluate(() => localStorage.getItem('tuki.v1.campana.recta'))).toBeNull()
})
