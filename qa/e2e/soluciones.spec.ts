import { abrirRevision, expect, type Page } from './entorno'
import { test } from './reloj-partida'
import recta from '../fixtures/recta.json' with { type: 'json' }

const boton = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function ganar(page: Page) {
  // Accelerated attempts can finish before a second pointer activation is accepted.
  await boton(page, 'Empujar').press('Enter')
  await page.evaluate(() => (window.tukiQA as unknown as { avanzarHastaResultado(): Promise<void> }).avanzarHastaResultado())
  await expect(page.getByRole('heading', { name: 'Completaste La recta' })).toBeVisible()
}

async function contarLecturas(page: Page) {
  const contador = await page.evaluateHandle(() => {
    const { almacen } = window.tukiRevision
    const transaccion = almacen.transaccion.bind(almacen)
    let lecturas = 0
    almacen.transaccion = (tablas, modo, operar) => {
      if (modo === 'readonly' && tablas.length === 1 && tablas[0] === 'soluciones') lecturas++
      return transaccion(tablas, modo, operar)
    }
    return () => lecturas
  })
  return () => contador.evaluate(leer => leer())
}

test('el historial agrupa avisos y lee una sola vez al renombrar o borrar sin perder la posición', async ({ page }) => {
  await abrirRevision(page)
  await page.evaluate(armado => window.tukiRevision.almacen.transaccion(['soluciones'], 'readwrite', tx => {
    const tabla = tx.objectStore('soluciones')
    for (let i = 0; i < 100; i++) tabla.add({
      id: 's' + i, nombre: 'Recta ' + i, desafio: 'La recta', origen: 'campana/recta',
      escenario: 'campana/recta/1', fecha: Date.now() - i * 1000, armado,
    })
    return () => undefined
  }), recta.armado)
  const lecturas = await contarLecturas(page)
  await boton(page, 'Historial de soluciones').click()
  const lista = page.locator('.soluciones-lista')
  await expect(lista.locator('article')).toHaveCount(100)
  const fila = lista.locator('[data-id="s60"]')
  const opciones = fila.getByRole('button', { name: /Más opciones/ })
  await opciones.click()
  const posicion = () => lista.evaluate(el => el.scrollTop)
  const antes = await posicion()
  expect(antes).toBeGreaterThan(0)
  expect(await lecturas()).toBe(1)
  await page.evaluate(async () => {
    const { almacen } = window.tukiRevision
    await almacen.transaccion(['soluciones'], 'readwrite', tx => {
      tx.objectStore('soluciones').delete('s99')
      return () => undefined
    })
    for (let i = 0; i < 3; i++) almacen.avisar()
  })
  await expect(lista.locator('article')).toHaveCount(100)
  await expect(opciones).toHaveAttribute('aria-expanded', 'true')
  expect(await lecturas()).toBe(1)
  await opciones.click()
  await expect(lista.locator('article')).toHaveCount(99)
  await expect(opciones).toBeFocused()
  expect(await posicion()).toBe(antes)
  expect(await lecturas()).toBe(2)

  await opciones.click()
  await fila.getByRole('button', { name: 'Renombrar' }).click()
  await fila.getByLabel('Nombre de la solución').fill('Recta propia')
  await fila.getByRole('button', { name: 'Guardar' }).click()
  await expect(fila.getByRole('heading')).toHaveText('Recta propia')
  await expect(opciones).toBeFocused()
  expect(await posicion()).toBe(antes)
  expect(await lecturas()).toBe(3)

  await opciones.click()
  await fila.getByRole('button', { name: 'Borrar', exact: true }).click()
  await fila.getByRole('button', { name: 'Confirmar borrado' }).click()
  await expect(fila).toHaveCount(0)
  await expect(lista.locator('.solucion-revisar').first()).toBeFocused()
  expect(await posicion()).toBe(antes)
  expect(await lecturas()).toBe(4)
})

test('el visor aplaza los cambios de otra pestaña hasta volver al historial', async ({ page, context }) => {
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  await ganar(page)
  await expect(page.locator('.save-status')).toBeHidden()
  const lecturas = await contarLecturas(page)
  await boton(page, 'Historial de soluciones').click()
  const fila = page.locator('.soluciones-lista article')
  const id = await fila.getAttribute('data-id')
  await fila.getByRole('button', { name: 'Revisar' }).click()
  await expect(page.frameLocator('iframe').getByRole('button', { name: 'Empujar' })).toBeEnabled()
  const otra = await context.newPage()
  try {
    await abrirRevision(otra)
    const aviso = await page.evaluateHandle(() => ({
      recibido: new Promise<void>(resolve => window.tukiRevision.almacen.addEventListener('cambio', () => resolve(), { once: true })),
    }))
    await otra.evaluate(async id => {
      const { almacen } = window.tukiRevision
      await almacen.transaccion(['soluciones'], 'readwrite', tx => {
        const tabla = tx.objectStore('soluciones'), registro = tabla.get(id)
        registro.onsuccess = () => tabla.put({ ...registro.result, nombre: 'Desde otra pestaña' })
        return () => undefined
      })
      almacen.avisar()
    }, id!)
    await aviso.evaluate(a => a.recibido)
    expect(await lecturas()).toBe(1)
  } finally { await otra.close() }
  await page.bringToFront()
  await boton(page, 'Volver').click()
  await expect(fila.getByRole('heading')).toHaveText('Desde otra pestaña')
  await expect(fila.getByRole('button', { name: 'Revisar' })).toBeFocused()
  expect(await lecturas()).toBe(2)
})

test('el historial se recupera de una lectura abortada y descarta resultados que ya cambiaron', async ({ page }) => {
  await abrirRevision(page)
  const lecturas = await contarLecturas(page)
  await page.evaluate(() => {
    const leer = IDBObjectStore.prototype.getAll
    IDBObjectStore.prototype.getAll = function (...args) {
      const req = leer.apply(this, args)
      if (this.name === 'soluciones') {
        IDBObjectStore.prototype.getAll = leer
        this.transaction.abort()
      }
      return req
    }
  })
  await boton(page, 'Historial de soluciones').click()
  const estado = page.locator('dialog.historial [role=status]')
  await expect(estado).toHaveText('No se pudo leer el historial.')
  const mensajes = await estado.evaluateHandle((el, armado) => {
    const vistos: string[] = []
    new MutationObserver(() => vistos.push(el.textContent ?? '')).observe(el, { childList: true })
    const { almacen } = window.tukiRevision
    const transaccion = almacen.transaccion.bind(almacen)
    // Entre la lectura de una lista vacía y su presentación entra otra solución.
    almacen.transaccion = (tablas, modo, operar) => {
      const resultado = transaccion(tablas, modo, operar)
      if (modo !== 'readonly' || !tablas.includes('soluciones')) return resultado
      almacen.transaccion = transaccion
      return resultado.then(async anterior => {
        await transaccion(['soluciones'], 'readwrite', tx => {
          tx.objectStore('soluciones').add({ id: 'nueva', origen: 'campana/recta', escenario: 'campana/recta/1',
            nombre: 'Reciente', desafio: 'La recta', fecha: Date.now(), armado })
          return () => undefined
        })
        for (let i = 0; i < 3; i++) almacen.avisar()
        return anterior
      })
    }
    almacen.avisar()
    return vistos
  }, recta.armado)
  await expect(page.locator('.soluciones-lista h3')).toHaveText('Reciente')
  await expect(estado).toBeEmpty()
  expect(await mensajes.jsonValue()).not.toContain('Todavía no hay soluciones guardadas.')
  expect(await lecturas()).toBe(3)
})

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
  await expect(historial.getByText('Primera victoria')).toBeVisible()
  await expect(historial.getByRole('button',{name:'Borrar',exact:true})).toHaveCount(0)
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
  await entradas.first().getByRole('button',{name:'Más opciones de Solución 2'}).click()
  await historial.getByRole('button',{name:'Borrar',exact:true}).click()
  await historial.getByRole('button',{name:'Confirmar borrado'}).click()
  await expect(entradas).toHaveCount(1)
  await expect(entradas.getByRole('heading')).toHaveText('Solución 1')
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
