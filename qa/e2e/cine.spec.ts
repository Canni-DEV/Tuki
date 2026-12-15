import { abrirRevision, expect, test, type Page } from './entorno'
import type { fixture } from '../../src/revision'
import type { nivelPorId } from '../../src/levels'
import type { Pelicula } from '../../src/pelicula'
import type { PrimeraVictoria, Solucion } from '../../src/soluciones'
import { idsNiveles } from '../../src/types'

type Revision = typeof window.tukiRevision & {fixture:typeof fixture; nivelPorId:typeof nivelPorId}
type QA = typeof window.tukiQA & { avanzarCine(segundos:number):void; avanzarHastaResultado():Promise<void> }
const estado = (page: Page) => page.evaluate(() => (window.tukiQA.estado() as { cine?: ReturnType<Pelicula['diagnostico']> }).cine)
const boton = (page: Page, name: string) => page.getByRole('button',{name,exact:true})

test('el progreso sin grabaciones conserva los logros y ofrece sólo las principales pendientes', async ({page}) => {
  await page.addInitScript(ids => window.tukiPrueba.sembrar({ completados:ids, movimiento:'reducido' }),idsNiveles)
  await abrirRevision(page)
  await boton(page,'La vuelta de honor').click()
  await expect(page.getByRole('heading',{name:'¡Completaste Tuki!'})).toBeVisible()
  await expect(page.locator('dialog [data-action^=jugar-]')).toHaveCount(20)
  await page.locator('dialog [data-action=jugar-recta]').click()
  await expect(boton(page,'Empujar')).toBeEnabled()
  expect(await page.evaluate(()=>window.tukiPrueba.progreso())).toHaveLength(23)
})

test('el visor dirige una solución temporal, permite volver a manual y no acredita victorias',async ({page}) => {
  await abrirRevision(page)
  await page.evaluate(async () => {
    const { almacen,fixture,nivelPorId } = window.tukiRevision as Revision
    const armado = await fixture('recta')
    await almacen.transaccion(['soluciones','escenarios'],'readwrite',tx => {
      tx.objectStore('escenarios').put(nivelPorId('recta'),'escena')
      tx.objectStore('soluciones').add({id:'uno',nombre:'Uno',armado,origen:'campana/recta',escenario:'escena',fecha:1,desafio:'La recta'})
      return () => undefined
    })
  })
  await page.goto('./?revision&miSolucion=uno')
  const select = page.getByLabel('Cámara de la repetición')
  await expect(select).toBeEnabled()
  await select.selectOption('cinematica')
  await expect(select).toBeEnabled()
  await expect(select).toHaveValue('cinematica')
  await boton(page,'Empujar').click()
  await expect(page.getByRole('heading',{name:'Meta alcanzada'})).toBeVisible()
  await select.selectOption('manual')
  await expect(boton(page,'Vista superior')).toBeEnabled()
  expect(await page.evaluate(()=>window.tukiPrueba.progreso())).toEqual([])
  expect(await page.evaluate(()=>window.tukiRevision.almacen.leer('repeticiones','uno'))).toBeUndefined()
})

test('recupera el historial, estrena al ganar la última mesa, encadena una variante y vuelve a Desafíos',async ({page},info) => {
  test.setTimeout(240000)
  await abrirRevision(page)
  const referencias=['recta','s','rampa','taza-fichas','vuelta','bajada','subibaja','salto','recepcion','puerta','disparo',
    'puente','espera','saltos','contrapeso','mate','a-los-saltos-autor','ciudad-de-cajas','correo','turno']
  await page.evaluate(async refs => {
    const { almacen,fixture,nivelPorId } = window.tukiRevision as Revision
    const armados = await Promise.all(refs.map(fixture))
    await almacen.transaccion(['perfil','soluciones','escenarios'],'readwrite',tx => {
      for (const armado of armados) {
        const n=nivelPorId(armado.nivel)
        tx.objectStore('perfil').put('true','tuki.v1.campana.'+n.id)
        tx.objectStore('escenarios').put(n,n.id)
        tx.objectStore('soluciones').add({ id:n.id,nombre:n.nombre,desafio:n.nombre,armado,escenario:n.id,origen:'campana/'+n.id,fecha:1 })
      }
      return () => undefined
    })
  },referencias)
  await page.reload()
  await page.waitForFunction(()=>!!window.tukiRevision)
  await expect.poll(()=>page.evaluate(async ()=>(await window.tukiRevision.almacen.leer<PrimeraVictoria>('primerasVictorias','turno'))?.lista),{timeout:90000}).toBe(true)
  expect(await page.evaluate(async ()=>(await window.tukiRevision.almacen.leer<Solucion>('soluciones','recta'))?.primera)).toBe('recuperada')
  await page.evaluate(()=>window.tukiQA.cargar('puente-de-doble-uso'))
  await boton(page,'Empujar').press('Enter')
  await page.evaluate(()=>(window.tukiQA as QA).avanzarHastaResultado())
  await expect.poll(async ()=>(await estado(page))?.estado,{timeout:90000}).toBe('accion')
  expect(await estado(page)).toMatchObject({indice:0,total:21})
  await page.keyboard.press('Space')
  await expect(boton(page,'Continuar')).toBeVisible()
  const pausa = await estado(page)
  await page.evaluate(()=>(window.tukiQA as QA).avanzarCine(1))
  expect(await estado(page)).toEqual(pausa)
  await page.keyboard.press('Space')
  await page.evaluate(()=>(window.tukiQA as QA).avanzarCine(1.2))
  // En render por software la captura puede durar más que la visibilidad de la barra.
  await page.keyboard.press('Space')
  await expect(boton(page,'Continuar')).toBeVisible()
  await page.screenshot({path:info.outputPath('detalle.png')})
  await page.getByLabel('Cámara de la película').selectOption('estable')
  expect(await estado(page)).toMatchObject({fijo:true,pausa:true})
  await boton(page,'Continuar').click()
  for (let indice=0;indice<21;indice++) {
    await expect.poll(async ()=>{ const s=await estado(page);return s?.estado==='accion'?s.indice:-1 }).toBe(indice)
    if (indice===19) await expect(page.getByRole('status').filter({hasText:'19b'})).toBeVisible()
    await page.evaluate(()=>(window.tukiQA as QA).avanzarCine(600))
  }
  await expect(page.getByText('Gracias por jugar.')).toBeVisible()
  await page.screenshot({path:info.outputPath('creditos.png')})
  await boton(page,'Volver a ver').click()
  await expect.poll(async ()=>(await estado(page))?.estado).toBe('accion')
  await page.keyboard.press('Escape')
  await expect(boton(page,'La vuelta de honor')).toBeVisible()
  await page.reload()
  await page.waitForFunction(()=>!!window.tukiQA)
  await expect(boton(page,'La vuelta de honor')).toBeVisible()
  expect(await estado(page)).toBeUndefined()
  expect(await page.evaluate(()=>window.tukiPrueba.progreso())).toHaveLength(21)
})
