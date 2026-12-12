import { abrirRevision, expect, test } from './entorno'
import { readFile } from 'node:fs/promises'
import type { Creacion } from '../../src/taller'
import type { Biblioteca } from '../../src/biblioteca'
import type { BibliotecaDesafios } from '../../src/biblioteca-desafios'
import type { Almacen } from '../../src/almacen'
import type { DocumentoDesafio } from '../../src/desafios'
import { inventario, perfil, type Armado } from '../../src/types'
import recta from '../../src/data/recta.json' with { type: 'json' }
import solucion from '../fixtures/recta.json' with { type: 'json' }
import type { PiezaColocada } from '../../src/types'

declare global {
  interface Window {
    tukiRevision: { almacen: Almacen; mesas(): Biblioteca; desafios(): BibliotecaDesafios }
    pruebaMesa: { biblioteca: Biblioteca; entrada: Creacion }
    lecturasIndice(): number
  }
}
const mesa = () => ({ esquema: 'tuki' as const, tipo: 'mesa' as const, version: 1 as const, formatoMesa: 'clasica' as const, ordenFisico: 'geometria' as const, nombre: 'Guardado', perfilFisico: perfil.id, conexiones: [], piezas: [
  { id: 'libro', tipo: 'libro' as const, apoyo: 'tablero', posicion: [0, 0, 0] as [number, number, number], giroY: 0 },
] })

test('las mesas y los desafíos comparten una lectura del índice por apertura del Taller', async ({ page }) => {
  await page.addInitScript(() => window.tukiPrueba.sembrar({ completados: ['recta'], audio: false, movimiento: 'reducido' }))
  await abrirRevision(page)
  await page.evaluate(async doc => {
    const { almacen, mesas } = window.tukiRevision
    await mesas().guardar(doc)
    const listar = almacen.listar.bind(almacen)
    let lecturas = 0
    almacen.listar = () => { lecturas++; return listar() }
    window.lecturasIndice = () => lecturas
  }, mesa())
  const lecturas = () => page.evaluate(() => window.lecturasIndice())
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mis desafíos' })).toBeVisible()
  expect(await lecturas()).toBe(1)
  await page.getByRole('button', { name: 'Abrir mesa' }).click()
  await page.getByRole('button', { name: 'Volver a mis mesas' }).click()
  await expect(page.getByRole('heading', { name: 'Mis desafíos' })).toBeVisible()
  expect(await lecturas()).toBe(2)
})

test('duplicar una mesa con nombre largo conserva el original y permite reabrir y exportar la copia', async ({ page }) => {
  await page.addInitScript(() => window.tukiPrueba.sembrar({ completados: ['recta'], audio: false, movimiento: 'reducido' }))
  await abrirRevision(page)
  const inicio = 'a'.repeat(70)
  const original = await page.evaluate(doc => window.tukiRevision.mesas().guardar(doc),
    { ...mesa(), nombre: inicio + '🧩' + 'b'.repeat(8) })
  const nombre = 'Copia de ' + inicio
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
  await page.getByRole('button', { name: 'Opciones de mesa' }).click()
  await page.getByRole('button', { name: 'Duplicar', exact: true }).click()
  await expect(page.getByRole('heading', { name: nombre, exact: true })).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
  await expect(page.locator('[data-creacion]')).toHaveCount(2)
  await expect(page.getByRole('button', { name: original.mesa.nombre, exact: true })).toHaveAttribute('data-creacion', original.id)
  const copia = page.getByRole('button', { name: nombre, exact: true })
  await expect(copia).not.toHaveAttribute('data-creacion', original.id)
  await copia.click()
  await expect(page.getByRole('heading', { name: nombre, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Abrir mesa', exact: true }).click()
  await expect(page.getByRole('heading', { name: nombre, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Más acciones' }).click()
  const descarga = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar mesa' }).click()
  const archivo = await descarga
  const exportada = JSON.parse(await readFile(await archivo.path(), 'utf8'))
  expect(exportada).toEqual({ ...original.mesa, nombre })
})

test('dos pestañas conservan ambas ediciones y rechazan un borrado desactualizado', async ({ page, context }) => {
  await abrirRevision(page)
  const id = await page.evaluate(async doc => {
    const biblioteca = window.tukiRevision.mesas(), entrada = await biblioteca.guardar(doc)
    window.pruebaMesa = { biblioteca, entrada }; return entrada.id
  }, mesa())
  const otra = await context.newPage(); await abrirRevision(otra)
  await otra.evaluate(async id => {
    const biblioteca = window.tukiRevision.mesas(), entrada = await biblioteca.cargar(id)
    window.pruebaMesa = { biblioteca, entrada }
  }, id)
  await page.evaluate(async () => {
    const { biblioteca, entrada } = window.pruebaMesa
    await biblioteca.guardar({ ...entrada.mesa, nombre: 'Primera pestaña' }, entrada.id, entrada.revisionGuardado)
  })
  const copia = await otra.evaluate(async () => {
    const { biblioteca, entrada } = window.pruebaMesa
    const copia = await biblioteca.guardar({ ...entrada.mesa, nombre: 'Segunda pestaña' }, entrada.id, entrada.revisionGuardado)
    await biblioteca.guardar({ ...copia.mesa, nombre: 'Segunda pestaña corregida' }, copia.id, copia.revisionGuardado)
    return copia
  })
  expect(copia.id).not.toBe(id); expect(copia.recuperada).toBe(true)
  const estado = await page.evaluate(async () => {
    const { biblioteca, entrada } = window.pruebaMesa
    let error = ''
    try { await biblioteca.borrar(entrada) } catch (e) { error = (e as Error).message }
    return { error, indice: await window.tukiRevision.almacen.listar() }
  })
  expect(estado.error).toContain('otra pestaña')
  expect(estado.indice.map(r => r.nombre).sort()).toEqual(['Primera pestaña', 'Segunda pestaña corregida'])
})

test('un fallo de IndexedDB rechaza el guardado y conserva el documento durable', async ({ page }) => {
  await abrirRevision(page)
  const resultado = await page.evaluate(async doc => {
    const biblioteca = window.tukiRevision.mesas(), entrada = await biblioteca.guardar(doc)
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'documentos') throw new DOMException('Sin espacio', 'QuotaExceededError')
      return put.apply(this, args)
    }
    let error = ''
    try { await biblioteca.guardar({ ...doc, nombre: 'No confirmado' }, entrada.id, entrada.revisionGuardado) }
    catch (e) { error = (e as Error).name }
    finally { IDBObjectStore.prototype.put = put }
    const original = await biblioteca.cargar(entrada.id)
    const guardada = await biblioteca.guardar({ ...doc, nombre: 'Reintentado' }, entrada.id, entrada.revisionGuardado)
    return { error, original, guardada }
  }, mesa())
  expect(resultado.error).toBe('QuotaExceededError')
  expect(resultado.original.mesa.nombre).toBe('Guardado')
  expect(resultado.original.revisionGuardado).toBe(1)
  expect(resultado.guardada.mesa.nombre).toBe('Reintentado')
})

test('una mesa sigue listada después de un fallo temporal del worker y se puede reintentar', async ({ page }) => {
  await abrirRevision(page)
  const resultado = await page.evaluate(async doc => {
    const { almacen } = window.tukiRevision, biblioteca = window.tukiRevision.mesas()
    const entrada = await almacen.guardar(crypto.randomUUID(), 0, doc, { clase: 'mesa', nombre: doc.nombre, objetos: 1 })
    const WorkerOriginal = window.Worker
    window.Worker = class { constructor() { throw new Error('Fallo temporal del worker') } } as unknown as typeof Worker
    let error = ''
    try { await biblioteca.cargar(entrada.id) } catch (e) { error = (e as Error).message }
    finally { window.Worker = WorkerOriginal }
    await biblioteca.abrir()
    const visible = biblioteca.listado.has(entrada.id), reintentada = await biblioteca.cargar(entrada.id)
    return { error, visible, reintentada }
  }, { ...mesa(), nombre: 'Reintento del worker' })
  expect(resultado.error).toContain('Fallo temporal')
  expect(resultado.visible).toBe(true)
  expect(resultado.reintentada.mesa.piezas).toHaveLength(1)
})

function desafioConIntento() {
  const doc: DocumentoDesafio = { esquema: 'tuki', tipo: 'desafio', version: 1, id: crypto.randomUUID(), revision: 1,
    estado: 'borrador', nombre: 'Original', motivo: '', formatoMesa: 'compacta', perfilFisico: perfil.id, catalogo: 'escenario-1',
    ordenFisico: 'geometria', empujon: { pieza: 'inicio', impulsoLocal: [0,0,.003], puntoLocal: [0,.04,0] },
    instalados: recta.objetos as PiezaColocada[], inventario: inventario({domino:solucion.armado.piezas.length}), permiteCableado: false,
    conexionesInstaladas: [], secuencias: [], solucion: { piezas: solucion.armado.piezas as PiezaColocada[], conexiones: [] } }
  const armado: Armado = { nivel: 'taller', revision: doc.revision, perfilFisico: perfil.id, piezas: doc.solucion.piezas, conexiones: [], saldo: inventario() }
  return { doc, armado }
}

test('una sesión sigue pudiendo guardar tras abrir otros desafíos y refrescar la biblioteca', async ({ page }) => {
  await abrirRevision(page)
  const { doc, armado } = desafioConIntento()
  const resultado = await page.evaluate(async ({ doc, armado }) => {
    const retos = window.tukiRevision.desafios()
    const activo = await retos.guardar(doc)
    const otro = await retos.guardar({ ...doc, id: crypto.randomUUID(), nombre: 'Otro' })
    await retos.cargar(otro.id)
    await retos.abrir()
    const guardado = await retos.guardarIntento(activo.id, activo.referencia, armado)
    const reabierto = await retos.cargar(activo.id)
    const ajeno = await retos.cargar(otro.id)
    await retos.borrar(otro)
    return { mismo: guardado.id === activo.id, intento: reabierto.intento,
      intentoAjeno: ajeno.intento, listado: [...retos.listado.keys()], activo: activo.id }
  }, { doc, armado })
  expect(resultado.mismo).toBe(true)
  expect(resultado.intento).toEqual(armado)
  expect(resultado.intentoAjeno).toBeUndefined()
  expect(resultado.listado).toEqual([resultado.activo])
})

test('guardar un intento nunca restaura el nombre anterior; otra revisión se recupera separadamente', async ({ page }) => {
  await abrirRevision(page)
  const { doc, armado } = desafioConIntento()
  const resultado = await page.evaluate(async ({ doc, armado }) => {
    const autor = window.tukiRevision.desafios(), jugador = window.tukiRevision.desafios()
    const original = await autor.guardar(doc), partida = await jugador.cargar(original.id)
    const renombrado = await autor.guardar({ ...doc, nombre: 'Renombrado' }, true, original.id, original.revisionGuardado)
    const intento = await jugador.guardarIntento(partida.id, partida.referencia, armado)
    const lectura = await autor.cargar(original.id)
    const cambiado = { ...renombrado.documento, revision: doc.revision + 1, inventario: { ...doc.inventario, domino: doc.inventario.domino + 1 } }
    await autor.guardar(cambiado, true, renombrado.id, renombrado.revisionGuardado)
    const recuperado = await jugador.guardarIntento(intento.id, intento.referencia, armado)
    return { nombre: lectura.documento.nombre, mismo: intento.id === original.id, copia: recuperado.id !== original.id,
      revisionCopia: recuperado.documento.revision, original: (await autor.cargar(original.id)).documento }
  }, { doc, armado })
  expect(resultado.nombre).toBe('Renombrado'); expect(resultado.mismo).toBe(true)
  expect(resultado.copia).toBe(true); expect(resultado.revisionCopia).toBe(1)
  expect(resultado.original.revision).toBe(2)
})

test('un registro ilegible permanece visible y puede descargarse', async ({ page }) => {
  await page.addInitScript(() => window.tukiPrueba.sembrar({ completados: ['recta'], audio: false, movimiento: 'reducido' }))
  await abrirRevision(page)
  await page.evaluate(async () => {
    await window.tukiRevision.almacen.guardar(crypto.randomUUID(), 0, { nombre: 'Archivo dañado' }, { clase: 'mesa', nombre: 'Archivo dañado', objetos: 0 })
  })
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Archivo dañado', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reintentar', exact: true })).toBeVisible()
  const descarga = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar archivo guardado', exact: true }).click()
  expect((await descarga).suggestedFilename()).toBe('Archivo-dañado.json')
  await page.getByRole('button', { name: 'Borrar mesa', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar mesa', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Archivo dañado', exact: true })).toHaveCount(0)
  expect(await page.evaluate(async () => (await window.tukiRevision.almacen.listar()).length)).toBe(0)
})


test('cambiar preferencias desde otra pestaña conserva una victoria recién obtenida', async ({ page }) => {
  await abrirRevision(page)
  const otra = await page.context().newPage()
  try {
    await abrirRevision(otra)
    await otra.getByRole('button', { name: 'Preferencias', exact: true }).click()
    await page.bringToFront()
    await page.evaluate(() => window.tukiQA.cargar('recta'))
    await page.getByRole('button', { name: 'Empujar', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Completaste La recta', exact: true })).toBeVisible()
    await otra.bringToFront()
    await otra.getByLabel('Apariencia').selectOption('oscuro')
    await otra.reload()
    await expect(otra.getByRole('button', { name: 'Taller libre', exact: true })).toBeEnabled()
    expect(await otra.evaluate(() => document.documentElement.dataset.apariencia)).toBe('oscuro')
    expect(await page.evaluate(() => window.tukiPrueba.progreso())).toContain('recta')
  } finally { await otra.close() }
})
